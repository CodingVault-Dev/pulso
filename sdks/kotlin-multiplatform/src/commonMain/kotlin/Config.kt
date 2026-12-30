package dev.pulso.shared

import kotlin.math.floor
import kotlinx.serialization.json.*

// Remote config values the dashboard publishes per app and environment, read with typed getters.
// Flags are a separate feature.

/** The reply of the config transport: 200 carries [body] and [etag], 304 only an optional [etag]. */
class PulsoConfigResponse(val status: Int, val body: String? = null, val etag: String? = null)

/** Fetches `GET /v1/config` with the given headers. A custom host adapter returns status, body and ETag. */
typealias ConfigFetcher = (String, Map<String, String>) -> PulsoConfigResponse

@OptIn(kotlin.time.ExperimentalTime::class)
internal class ConfigState(endpoint: String, appKey: String, key: String?, val defaults: JsonObject) {
    val key = key?.trim()?.takeIf { usableConfigKey(it) }
    val cacheId = this.key?.let { configCacheKey(endpoint, appKey, it) }
    val caches = mutableMapOf<String, ConfigCache>()
    var entries = emptyMap<String, ConfigEntry>()
    var merged = defaults
    var version = 0L
    var etag: String? = null
    var hasCache = false
    var busy = false
    var lastAttempt: kotlin.time.ComparableTimeMark? = null
    val listeners = mutableSetOf<() -> Unit>()
}

internal enum class ConfigType(val wire: String) {
    BOOLEAN("boolean"),
    STRING("string"),
    NUMBER("number"),
    JSON("json");

    companion object {
        fun from(value: String?): ConfigType? = entries.firstOrNull { it.wire == value }
    }
}

internal data class ConfigEntry(val type: ConfigType, val value: JsonElement)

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
 * shown once in the dashboard — never lands in storage, logs or the URL.
 */
fun configCacheKey(endpoint: String, appKey: String, configKey: String): String =
    "pulso:config:${fnv1a("$endpoint|$appKey|$configKey")}"

internal fun configVersionOf(value: JsonElement?): Long? {
    val primitive = value as? JsonPrimitive ?: return null
    if (primitive.isString || primitive.isBoolean) return null
    val number = primitive.content.toDoubleOrNull() ?: return null
    if (!number.isFinite() || number < 0 || number != floor(number) || number > Long.MAX_VALUE.toDouble()) return null
    return number.toLong()
}

private fun JsonPrimitive.text() = if (isString) content else null

/** kotlinx.serialization has no isBoolean flag: a boolean is an unquoted true/false literal. */
private val JsonPrimitive.isBoolean: Boolean
    get() = !isString && booleanOrNull != null

internal fun defaultConfigKind(value: JsonElement?): ConfigType? =
    when (value) {
        null, JsonNull -> null
        is JsonObject, is JsonArray -> ConfigType.JSON
        is JsonPrimitive ->
            when {
                value.isString -> ConfigType.STRING
                value.isBoolean -> ConfigType.BOOLEAN
                value.content.toDoubleOrNull()?.isFinite() == true -> ConfigType.NUMBER
                else -> null
            }
        else -> null
    }

private fun validNumber(primitive: JsonPrimitive): Boolean =
    !primitive.isString && !primitive.isBoolean && primitive.content.toDoubleOrNull()?.isFinite() == true

/** Keeps the valid entries of a published or stored `values` object, so corrupt ones never reach a getter. */
internal fun readConfigEntries(values: JsonObject): Map<String, ConfigEntry> {
    val out = LinkedHashMap<String, ConfigEntry>()
    for ((key, item) in values) {
        val obj = item as? JsonObject ?: continue
        val type = ConfigType.from((obj["type"] as? JsonPrimitive)?.text()) ?: continue
        val raw = obj["value"] ?: continue
        if (raw is JsonNull) continue
        val valid =
            when (type) {
                ConfigType.BOOLEAN -> (raw as? JsonPrimitive)?.isBoolean == true
                ConfigType.STRING -> (raw as? JsonPrimitive)?.isString == true
                ConfigType.NUMBER -> raw is JsonPrimitive && validNumber(raw)
                ConfigType.JSON -> raw is JsonObject || raw is JsonArray
            }
        if (valid) out[key] = ConfigEntry(type, raw)
    }
    return out
}

internal fun overlayConfig(defaults: JsonObject, entries: Map<String, ConfigEntry>): JsonObject =
    JsonObject(defaults.toMap() + entries.mapValues { it.value.value })

private fun sameKind(entry: ConfigEntry, value: JsonElement?): Boolean =
    entry.type == defaultConfigKind(value)

internal fun readConfigValue(
    entries: Map<String, ConfigEntry>,
    defaults: JsonObject,
    key: String,
    fallback: JsonElement?,
    hasFallback: Boolean,
): JsonElement? {
    val entry = entries[key]
    val hasDefault = defaults.containsKey(key)
    val default = defaults[key]
    if (entry == null) return if (hasFallback) fallback else default
    if (!hasFallback && !hasDefault) return entry.value
    val expected = if (hasFallback) fallback else default
    return if (sameKind(entry, expected)) entry.value else expected
}

internal fun readConfigBoolean(
    entries: Map<String, ConfigEntry>,
    defaults: JsonObject,
    key: String,
    fallback: Boolean?,
): Boolean {
    val entry = entries[key]
    if (entry?.type == ConfigType.BOOLEAN) return (entry.value as JsonPrimitive).boolean
    if (fallback != null) return fallback
    val default = defaults[key] as? JsonPrimitive
    return if (default?.isBoolean == true) default.boolean else false
}

internal fun readConfigString(
    entries: Map<String, ConfigEntry>,
    defaults: JsonObject,
    key: String,
    fallback: String?,
): String {
    val entry = entries[key]
    if (entry?.type == ConfigType.STRING) return (entry.value as JsonPrimitive).content
    if (fallback != null) return fallback
    val default = defaults[key] as? JsonPrimitive
    return if (default?.isString == true) default.content else ""
}

internal fun readConfigNumber(
    entries: Map<String, ConfigEntry>,
    defaults: JsonObject,
    key: String,
    fallback: Number?,
): Double {
    val entry = entries[key]
    if (entry?.type == ConfigType.NUMBER) return (entry.value as JsonPrimitive).content.toDouble()
    if (fallback != null) return fallback.toDouble()
    val default = defaults[key] as? JsonPrimitive
    return if (default != null && validNumber(default)) default.content.toDouble() else 0.0
}

internal fun readConfigJson(
    entries: Map<String, ConfigEntry>,
    defaults: JsonObject,
    key: String,
    fallback: JsonElement?,
): JsonElement? {
    val entry = entries[key]
    if (entry?.type == ConfigType.JSON) return entry.value
    if (fallback != null) return fallback
    val default = defaults[key]
    return if (default is JsonObject || default is JsonArray) default else null
}
