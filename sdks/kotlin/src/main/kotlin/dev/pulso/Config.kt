package dev.pulso

import java.io.File
import java.net.HttpURLConnection
import java.net.URL
import org.json.JSONArray
import org.json.JSONObject

// Remote config values the dashboard publishes per app and environment, read with typed getters.
// Flags are a separate feature.

/** The reply of the config transport: 200 carries [body] and [etag], 304 only an optional [etag]. */
class PulsoConfigResponse(val status: Int, val body: String? = null, val etag: String? = null)

/** Fetches `GET /v1/config` with the given headers. A custom transport returns status, body and ETag. */
typealias ConfigFetcher = (URL, Map<String, String>) -> PulsoConfigResponse

internal class ConfigState(endpoint: String, appKey: String, directory: File?, key: String?, defaults: Map<String, Any?>) {
    val key = key?.trim()?.takeIf { usableConfigKey(it) }
    val defaults = normalizeConfigDefaults(defaults)
    val cacheId = this.key?.let { configCacheKey(endpoint, appKey, it) }
    val cacheFile = cacheId?.let { directory?.let { dir -> configFileFor(dir, it) } }
    @Volatile var entries: Map<String, ConfigEntry> = emptyMap()
    @Volatile var merged: Map<String, Any?> = this.defaults
    @Volatile var version = 0L
    var etag: String? = null
    var hasCache = false
    var lastAttemptNanos: Long? = null
    val listeners = mutableSetOf<() -> Unit>()
    val lock = Any()
    var inflight: java.util.concurrent.CompletableFuture<Boolean>? = null
    var force = false
}

internal enum class ConfigType(val wire: String) {
    BOOLEAN("boolean"),
    STRING("string"),
    NUMBER("number"),
    JSON("json");

    companion object {
        fun from(value: Any?): ConfigType? = entries.firstOrNull { it.wire == value }
    }
}

internal data class ConfigEntry(val type: ConfigType, val value: Any?)

internal data class ConfigCache(val version: Long, val entries: Map<String, ConfigEntry>, val etag: String?)

private val SECRET_PREFIXES = listOf("sk_", "pat_", "rcw_", "Bearer ")

/**
 * Only a per-app, per-environment public config key is accepted. Anything else — a missing key, an
 * app public key or a secret — disables Remote Config without making requests.
 */
internal fun usableConfigKey(key: String?): Boolean {
    val text = key?.trim() ?: return false
    return text.startsWith("pck_") && text.length > 4 && SECRET_PREFIXES.none { text.startsWith(it) }
}

/** FNV-1a over the identity, matching the JavaScript SDK so cache scope is predictable. */
internal fun fnv1a(text: String): String {
    var hash = 0x811c9dc5.toInt()
    for (character in text) {
        hash = hash xor character.code
        hash *= 0x01000193
    }
    return (hash.toLong() and 0xffffffffL).toString(16).padStart(8, '0')
}

/**
 * Where a client stores its config: a hash of endpoint, app key and config key. The config key itself —
 * shown once in the dashboard — never lands in storage, in logs or in the URL.
 */
fun configCacheKey(endpoint: String, appKey: String, configKey: String): String =
    "pulso:config:${fnv1a("$endpoint|$appKey|$configKey")}"

internal fun configFileFor(directory: File, cacheKey: String): File =
    File(directory, "pulso-config-${cacheKey.substringAfterLast(':')}.json")

internal fun configVersionOf(value: Any?): Long? {
    val number =
        when (value) {
            is Int -> value.toDouble()
            is Long -> value.toDouble()
            is Number -> value.toDouble()
            else -> return null
        }
    if (!number.isFinite() || number < 0 || number != kotlin.math.floor(number) || number > Long.MAX_VALUE.toDouble())
        return null
    return number.toLong()
}

private fun jsonValue(value: Any?): Any =
    when (value) {
        is JSONObject, is JSONArray, is Boolean, is String, is Number -> value
        is Map<*, *> -> JSONObject().also { obj -> value.forEach { (key, item) -> if (key is String) obj.put(key, jsonValue(item)) } }
        is Iterable<*> -> JSONArray().also { array -> value.forEach { array.put(jsonValue(it)) } }
        is Array<*> -> JSONArray().also { array -> value.forEach { array.put(jsonValue(it)) } }
        null -> JSONObject.NULL
        else -> value.toString()
    }

internal fun copyConfigJson(value: Any?): Any? =
    when (value) {
        is JSONObject -> JSONObject(value.toString())
        is JSONArray -> JSONArray(value.toString())
        is Map<*, *> -> jsonValue(value)
        is Iterable<*> -> jsonValue(value)
        is Array<*> -> jsonValue(value)
        else -> value
    }

/** Keeps the supported local defaults and normalises numbers and JSON values like the server's. */
internal fun normalizeConfigDefaults(defaults: Map<String, Any?>): Map<String, Any?> =
    LinkedHashMap<String, Any?>().also { out ->
        defaults.forEach { (key, value) ->
            when (value) {
                is Boolean, is String -> out[key] = value
                is Number -> if (value.toDouble().isFinite()) out[key] = value.toDouble()
                is JSONObject, is JSONArray, is Map<*, *>, is Iterable<*>, is Array<*> -> out[key] = jsonValue(value)
            }
        }
    }

internal fun defaultConfigKind(value: Any?): ConfigType? =
    when (value) {
        is Boolean -> ConfigType.BOOLEAN
        is String -> ConfigType.STRING
        is Number -> if (value.toDouble().isFinite()) ConfigType.NUMBER else null
        is JSONObject, is JSONArray, is Map<*, *>, is Iterable<*>, is Array<*> -> ConfigType.JSON
        else -> null
    }

private fun validConfigValue(type: ConfigType, value: Any?): Boolean =
    when (type) {
        ConfigType.BOOLEAN -> value is Boolean
        ConfigType.STRING -> value is String
        ConfigType.NUMBER -> value is Number && value.toDouble().isFinite()
        ConfigType.JSON -> value is JSONObject || value is JSONArray
    }

/** Keeps the valid entries of a published or stored `values` object, so corrupt ones never reach a getter. */
internal fun readConfigEntries(values: JSONObject): Map<String, ConfigEntry> {
    val out = LinkedHashMap<String, ConfigEntry>()
    for (key in values.keys()) {
        val item = values.optJSONObject(key) ?: continue
        val type = ConfigType.from(item.opt("type")) ?: continue
        val value = item.opt("value")
        if (value == null || value === JSONObject.NULL || !validConfigValue(type, value)) continue
        val normalized =
            when (type) {
                ConfigType.NUMBER -> (value as Number).toDouble()
                ConfigType.JSON -> copyConfigJson(value)
                else -> value
            }
        out[key] = ConfigEntry(type, normalized)
    }
    return out
}

internal fun overlayConfig(defaults: Map<String, Any?>, entries: Map<String, ConfigEntry>): Map<String, Any?> {
    val out = LinkedHashMap<String, Any?>(defaults)
    entries.forEach { (key, entry) -> out[key] = entry.value }
    return out
}

private fun sameKind(entry: ConfigEntry, value: Any?): Boolean =
    if (entry.type == ConfigType.JSON) defaultConfigKind(value) == ConfigType.JSON
    else entry.type == defaultConfigKind(value)

internal fun readConfigValue(
    entries: Map<String, ConfigEntry>,
    defaults: Map<String, Any?>,
    key: String,
    fallback: Any?,
    hasFallback: Boolean,
): Any? {
    val entry = entries[key]
    val default = if (defaults.containsKey(key)) defaults[key] else null
    if (entry == null) return if (hasFallback) fallback else default
    val expected = if (hasFallback) fallback else default
    if (!hasFallback && !defaults.containsKey(key)) return copyConfigJson(entry.value)
    return if (sameKind(entry, expected)) copyConfigJson(entry.value) else expected
}

internal fun readConfigBoolean(
    entries: Map<String, ConfigEntry>,
    defaults: Map<String, Any?>,
    key: String,
    fallback: Boolean?,
): Boolean {
    val entry = entries[key]
    if (entry?.type == ConfigType.BOOLEAN) return entry.value as Boolean
    if (fallback != null) return fallback
    return defaults[key] as? Boolean ?: false
}

internal fun readConfigString(
    entries: Map<String, ConfigEntry>,
    defaults: Map<String, Any?>,
    key: String,
    fallback: String?,
): String {
    val entry = entries[key]
    if (entry?.type == ConfigType.STRING) return entry.value as String
    if (fallback != null) return fallback
    return defaults[key] as? String ?: ""
}

internal fun readConfigNumber(
    entries: Map<String, ConfigEntry>,
    defaults: Map<String, Any?>,
    key: String,
    fallback: Number?,
): Double {
    val entry = entries[key]
    if (entry?.type == ConfigType.NUMBER) return (entry.value as Number).toDouble()
    if (fallback != null) return fallback.toDouble()
    val default = defaults[key]
    return if (default is Number && default.toDouble().isFinite()) default.toDouble() else 0.0
}

internal fun readConfigJson(
    entries: Map<String, ConfigEntry>,
    defaults: Map<String, Any?>,
    key: String,
    fallback: Any?,
): Any? {
    val entry = entries[key]
    if (entry?.type == ConfigType.JSON) return copyConfigJson(entry.value)
    if (fallback != null) return fallback
    val default = defaults[key]
    return if (default is JSONObject || default is JSONArray) copyConfigJson(default) else null
}

internal fun defaultConfigFetch(url: URL, headers: Map<String, String>): PulsoConfigResponse {
    val connection = url.openConnection() as HttpURLConnection
    try {
        connection.instanceFollowRedirects = false
        connection.connectTimeout = 15000
        connection.readTimeout = 15000
        connection.requestMethod = "GET"
        headers.forEach { (name, value) -> connection.setRequestProperty(name, value) }
        val status = connection.responseCode
        val etag = connection.getHeaderField("ETag")?.takeIf { it.isNotEmpty() }
        if (status == 200) {
            val body = connection.inputStream.bufferedReader().use { it.readText() }
            return PulsoConfigResponse(status, body, etag)
        }
        runCatching { connection.errorStream?.close() }
        return PulsoConfigResponse(status, null, etag)
    } finally {
        connection.disconnect()
    }
}
