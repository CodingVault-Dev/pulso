import { Effect } from "effect";
import { HttpServerResponse } from "effect/http";
import {
  configEnv,
  configKeyPatchSchema,
  configKeySchema,
  configPublicKeyCreateSchema,
  configPublishSchema,
  configRollbackSchema,
} from "../remote-config-schemas.ts";
import { configEtag, etagMatches, type ConfigError } from "../remote-config.ts";
import type { Services } from "../services.ts";
import { type Ctx, issueOf, json, noContent } from "./http.ts";
import type { Router } from "./router.ts";

const problem = (error: ConfigError) =>
  json(
    {
      error: error.error,
      ...(error.currentVersion !== undefined ? { currentVersion: error.currentVersion } : {}),
      ...(error.currentRevision !== undefined ? { currentRevision: error.currentRevision } : {}),
    },
    error.status,
  );

const envOf = (c: Ctx) => configEnv(c.param("env"));

/** Remote Config admin API and the public SDK endpoint. */
export const remoteConfigRoutes = ({ add, requireApp, scoped }: Router, { remoteConfig }: Services) => {
  // ───────── Admin: key definitions ─────────

  scoped("config/keys", (_c, a) => json({ keys: remoteConfig.listKeys(a.id) }));

  add(
    "POST",
    "/api/apps/:appId/config/keys",
    (c) =>
      Effect.gen(function* () {
        const a = requireApp(c);
        if (!a) return json({ error: "not found" }, 404);
        const parsed = configKeySchema.safeParse(yield* c.body);
        if (!parsed.success) return json({ error: issueOf(parsed.error) ?? "Invalid config key" }, 400);
        const result = remoteConfig.createKey(a.id, parsed.data);
        if (!result.ok) return problem(result);
        c.audit.target = result.value.key;
        c.audit.details = {
          type: result.value.type,
          archived: result.value.archived,
          revision: result.value.revision,
        };
        return json(result.value, 201);
      }),
    { guard: "write", audit: "config.key.create" },
  );

  add(
    "PATCH",
    "/api/apps/:appId/config/keys/:key",
    (c) =>
      Effect.gen(function* () {
        const a = requireApp(c);
        if (!a) return json({ error: "not found" }, 404);
        const parsed = configKeyPatchSchema.safeParse(yield* c.body);
        if (!parsed.success) return json({ error: issueOf(parsed.error) ?? "Invalid config key" }, 400);
        const result = remoteConfig.updateKey(a.id, c.param("key"), parsed.data);
        if (!result.ok) return problem(result);
        c.audit.target = result.value.key;
        c.audit.details = {
          type: result.value.type,
          archived: result.value.archived,
          revision: result.value.revision,
          defaultValueChanged: parsed.data.defaultValue !== undefined,
          descriptionChanged: parsed.data.description !== undefined,
        };
        return json(result.value);
      }),
    { guard: "write", audit: "config.key.update" },
  );

  // ───────── Admin: versions and active snapshot ─────────

  add("GET", "/api/apps/:appId/config/envs/:env/active", (c) => {
    const a = requireApp(c);
    if (!a) return json({ error: "not found" }, 404);
    const env = envOf(c);
    if (!env) return json({ error: "Unknown environment" }, 400);
    return json(remoteConfig.activeVersion(a.id, env));
  });

  add("GET", "/api/apps/:appId/config/envs/:env/versions", (c) => {
    const a = requireApp(c);
    if (!a) return json({ error: "not found" }, 404);
    const env = envOf(c);
    if (!env) return json({ error: "Unknown environment" }, 400);
    return json({ versions: remoteConfig.listVersions(a.id, env) });
  });

  add(
    "POST",
    "/api/apps/:appId/config/envs/:env/versions",
    (c) =>
      Effect.gen(function* () {
        const a = requireApp(c);
        if (!a) return json({ error: "not found" }, 404);
        const env = envOf(c);
        if (!env) return json({ error: "Unknown environment" }, 400);
        const parsed = configPublishSchema.safeParse(yield* c.body);
        if (!parsed.success) return json({ error: issueOf(parsed.error) ?? "Invalid configuration" }, 400);
        // Audit is written inside the same transaction as the snapshot and active version.
        const result = remoteConfig.publish(a.id, env, parsed.data, c.principal, c.remote);
        if (!result.ok) return problem(result);
        return json(result.value, 201);
      }),
    {
      guard: "write",
      limit: 131_072,
      tooLarge: () => json({ error: "Published configuration exceeds 64 KiB" }, 413),
    },
  );

  add("GET", "/api/apps/:appId/config/envs/:env/versions/:version", (c) => {
    const a = requireApp(c);
    if (!a) return json({ error: "not found" }, 404);
    const env = envOf(c);
    if (!env) return json({ error: "Unknown environment" }, 400);
    const raw = c.param("version");
    if (!/^(0|[1-9]\d{0,9})$/.test(raw)) return json({ error: "Invalid version" }, 400);
    const version = Number(raw);
    if (!Number.isSafeInteger(version)) return json({ error: "Invalid version" }, 400);
    const snapshot = remoteConfig.getVersion(a.id, env, version);
    return snapshot ? json(snapshot) : json({ error: "not found" }, 404);
  });

  add(
    "POST",
    "/api/apps/:appId/config/envs/:env/rollback",
    (c) =>
      Effect.gen(function* () {
        const a = requireApp(c);
        if (!a) return json({ error: "not found" }, 404);
        const env = envOf(c);
        if (!env) return json({ error: "Unknown environment" }, 400);
        const parsed = configRollbackSchema.safeParse(yield* c.body);
        if (!parsed.success) return json({ error: issueOf(parsed.error) ?? "Invalid rollback" }, 400);
        // Audit is written inside the same transaction as the new snapshot and active version.
        const result = remoteConfig.rollback(a.id, env, parsed.data, c.principal, c.remote);
        if (!result.ok) return problem(result);
        return json(result.value, 201);
      }),
    { guard: "write" },
  );

  // ───────── Admin: public config keys ─────────

  add("GET", "/api/apps/:appId/config/envs/:env/keys", (c) => {
    const a = requireApp(c);
    if (!a) return json({ error: "not found" }, 404);
    const env = envOf(c);
    if (!env) return json({ error: "Unknown environment" }, 400);
    const result = remoteConfig.listPublicKeys(a.id, env);
    return result.ok ? json({ keys: result.value }) : problem(result);
  });

  add(
    "POST",
    "/api/apps/:appId/config/envs/:env/keys",
    (c) =>
      Effect.gen(function* () {
        const a = requireApp(c);
        if (!a) return json({ error: "not found" }, 404);
        const env = envOf(c);
        if (!env) return json({ error: "Unknown environment" }, 400);
        const parsed = configPublicKeyCreateSchema.safeParse((yield* c.body) ?? {});
        if (!parsed.success) return json({ error: issueOf(parsed.error) ?? "Invalid key name" }, 400);
        const result = remoteConfig.createPublicKey(a.id, env, parsed.data, c.principal);
        if (!result.ok) return problem(result);
        c.audit.target = result.value.id;
        c.audit.details = { env, name: result.value.name };
        return json(result.value, 201);
      }),
    { guard: "write", audit: "config.public_key.create" },
  );

  add(
    "DELETE",
    "/api/apps/:appId/config/envs/:env/keys/:keyId",
    (c) => {
      const a = requireApp(c);
      if (!a) return json({ error: "not found" }, 404);
      const env = envOf(c);
      if (!env) return json({ error: "Unknown environment" }, 400);
      const keyId = c.param("keyId");
      const result = remoteConfig.revokePublicKey(a.id, env, keyId, c.principal);
      if (!result.ok) return problem(result);
      c.audit.target = keyId;
      c.audit.details = { env };
      return noContent();
    },
    { guard: "write", audit: "config.public_key.revoke" },
  );

  // ───────── SDK ─────────

  add("GET", "/v1/config", (c) => {
    const config = remoteConfig.publicConfig(c.header("x-pulso-config-key"));
    if (!config) return json({ error: "invalid config key" }, 401);
    const etag = configEtag(config);
    const headers = {
      etag,
      "cache-control": "no-cache",
      vary: "x-pulso-config-key, if-none-match",
      "access-control-expose-headers": "ETag",
    };
    if (etagMatches(c.header("if-none-match"), etag)) return HttpServerResponse.empty({ status: 304, headers });
    return json(config).pipe(HttpServerResponse.setHeaders(headers));
  });
};
