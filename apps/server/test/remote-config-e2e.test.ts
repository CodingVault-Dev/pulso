import { beforeEach, describe, expect, it } from "bun:test";
import { configCacheKey } from "../../../packages/sdk/src/config.js";
import { config, createClient, memoryStorage } from "../../../packages/sdk/src/modules.js";
import { createApp } from "../src/app.ts";
import { type DB, openDb } from "../src/db.ts";

const ADMIN = "adm_e2e_config";
let db: DB;
let app: ReturnType<typeof createApp>;

const api = async (path: string, init: { method?: string; body?: unknown } = {}) => {
  const res = await app.request(path, {
    method: init.method ?? "GET",
    headers: { authorization: `Bearer ${ADMIN}` },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null } as { status: number; body: any };
};

const base = (appId: string, env = "dev") => `/api/apps/${appId}/config/envs/${env}`;

const sdkClient = async (
  publicKey: string,
  configKey: string,
  options: {
    storage?: ReturnType<typeof memoryStorage>;
    calls?: { url: string; method: string; headers: Record<string, string> }[];
  } = {},
) => {
  const storage = options.storage ?? memoryStorage();
  const calls = options.calls ?? [];
  const client = createClient({
    endpoint: "https://pulso.test",
    publicKey,
    storage,
    app: { version: "1.0.0", platform: "ios" },
    fetch: ((input: string, init: RequestInit = {}) => {
      calls.push({
        url: input,
        method: init.method ?? "GET",
        headers: (init.headers ?? {}) as Record<string, string>,
      });
      return app.request(input, init);
    }) as unknown as typeof fetch,
    modules: [
      config({
        configKey,
        defaults: { paywall_title: "Fallback", max_upload: 5, banner: "Local banner" },
        refreshIntervalMs: 0,
      }),
    ],
  });
  await client.ready;
  return { client, storage, calls };
};

beforeEach(() => {
  db = openDb(":memory:");
  app = createApp(db, { adminToken: ADMIN, publicUrl: "https://pulso.example.com" });
});

describe("Remote Config end to end", () => {
  it("publishes with merge semantics and delivers through the real JS SDK with ETag revalidation, env isolation and revocation", async () => {
    const created = (await api("/api/apps", { method: "POST", body: { name: "SDK Config" } })).body as {
      id: string;
      publicKey: string;
    };
    for (const key of [
      { key: "paywall_title", type: "string", defaultValue: "Hello" },
      { key: "max_upload", type: "number", defaultValue: 10 },
      { key: "banner", type: "string", defaultValue: "Welcome" },
    ])
      expect((await api(`/api/apps/${created.id}/config/keys`, { method: "POST", body: key })).status).toBe(201);

    expect(
      (
        await api(`${base(created.id, "dev")}/versions`, {
          method: "POST",
          body: { values: { paywall_title: { value: "Pro" }, max_upload: { value: 20, enabled: false } } },
        })
      ).status,
    ).toBe(201);
    expect(
      (
        await api(`${base(created.id, "prod")}/versions`, {
          method: "POST",
          body: { values: { paywall_title: { value: "Production" } } },
        })
      ).status,
    ).toBe(201);

    const devKeyRes = await api(`${base(created.id, "dev")}/keys`, { method: "POST", body: { name: "iOS dev" } });
    const prodKeyRes = await api(`${base(created.id, "prod")}/keys`, { method: "POST", body: { name: "iOS prod" } });
    expect(devKeyRes.body.key).toStartWith("pck_");
    expect(devKeyRes.body.key).not.toBe(prodKeyRes.body.key);

    const devCalls: { url: string; method: string; headers: Record<string, string> }[] = [];
    const dev = await sdkClient(created.publicKey, devKeyRes.body.key, { calls: devCalls });
    await dev.client.refreshConfig();
    expect(dev.client.getString("paywall_title")).toBe("Pro");
    expect(dev.client.getNumber("max_upload")).toBe(5); // disabled on the server, so the SDK keeps its default
    expect(dev.client.getString("banner")).toBe("Welcome");
    const first = devCalls.find((call) => new URL(call.url).pathname === "/v1/config");
    expect(first?.method).toBe("GET");
    expect(first?.url).not.toContain("?");
    expect(first?.headers["x-pulso-config-key"]).toBe(devKeyRes.body.key);
    expect(first?.headers["if-none-match"]).toBeUndefined();

    const firstEtag =
      (await app
        .request("/v1/config", { headers: { "x-pulso-config-key": devKeyRes.body.key } })
        .then((res) => res.headers.get("etag"))) ?? "";
    expect(firstEtag).toMatch(/^"[a-f0-9]{64}"$/);
    await dev.client.refreshConfig();
    const second = devCalls.filter((call) => new URL(call.url).pathname === "/v1/config")[1];
    expect(second?.headers["if-none-match"]).toBe(firstEtag);
    expect(dev.client.getString("paywall_title")).toBe("Pro"); // 304 keeps the snapshot

    // A partial publish changes only the supplied key, keeps max_upload disabled and adds the new key's default.
    expect(
      (
        await api(`${base(created.id, "dev")}/versions`, {
          method: "POST",
          body: { values: { paywall_title: { value: "Basic" } }, expectedVersion: 1, message: "Partial" },
        })
      ).status,
    ).toBe(201);
    await dev.client.refreshConfig();
    expect(dev.client.getString("paywall_title")).toBe("Basic");
    expect(dev.client.getNumber("max_upload")).toBe(5); // still disabled, not reset or enabled
    expect(dev.client.getString("banner")).toBe("Welcome");
    const active = (await api(`${base(created.id, "dev")}/active`)).body;
    expect(active.values.max_upload).toEqual({ type: "number", value: 20, enabled: false });
    expect(active.values.banner).toEqual({ type: "string", value: "Welcome", enabled: true });

    // Another environment's key sees only its own snapshot and cache entry.
    const prod = await sdkClient(created.publicKey, prodKeyRes.body.key);
    await prod.client.refreshConfig();
    expect(prod.client.getString("paywall_title")).toBe("Production");
    expect(prod.client.getString("banner")).toBe("Welcome");
    const devCache = await dev.storage.getItem(configCacheKey("https://pulso.test", created.publicKey, devKeyRes.body.key));
    const prodCache = await prod.storage.getItem(configCacheKey("https://pulso.test", created.publicKey, prodKeyRes.body.key));
    expect(devCache).toContain("Basic");
    expect(devCache).not.toContain(devKeyRes.body.key);
    expect(devCache).not.toContain("Production");
    expect(prodCache).toContain("Production");
    expect(prodCache).not.toContain(prodKeyRes.body.key);

    // Revoking the dev key makes it invalid: a fresh client falls back to defaults and caches nothing.
    expect((await api(`${base(created.id, "dev")}/keys/${devKeyRes.body.id}`, { method: "DELETE" })).status).toBe(204);
    const revoked = await sdkClient(created.publicKey, devKeyRes.body.key);
    await revoked.client.refreshConfig();
    expect(revoked.client.getString("paywall_title")).toBe("Fallback");
    expect(await revoked.storage.getItem(configCacheKey("https://pulso.test", created.publicKey, devKeyRes.body.key))).toBeNull();
    expect(prod.client.getString("paywall_title")).toBe("Production");

    // An invalid prefix never reaches the network.
    const invalidCalls: typeof devCalls = [];
    const invalid = await sdkClient(created.publicKey, "pk_cfg_dev_wrong_prefix", { calls: invalidCalls });
    await invalid.client.refreshConfig();
    expect(invalid.client.getString("paywall_title")).toBe("Fallback");
    expect(invalidCalls.filter((call) => new URL(call.url).pathname === "/v1/config")).toHaveLength(0);
    expect(
      await invalid.storage.getItem(configCacheKey("https://pulso.test", created.publicKey, "pk_cfg_dev_wrong_prefix")),
    ).toBeNull();

    dev.client.close();
    prod.client.close();
    revoked.client.close();
    invalid.client.close();
  });
});
