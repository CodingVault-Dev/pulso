import { afterEach, describe, expect, it } from "bun:test";
import { configCacheKey } from "../src/config.js";
import { config, createClient, memoryStorage, type ModularOptions, type PulsoModule } from "../src/modules.js";
import { fakeServer } from "./helpers.js";

const settle = (ms = 25) => new Promise((r) => setTimeout(r, ms));
const open: { close: () => void }[] = [];
afterEach(() => {
  for (const client of open.splice(0)) client.close();
});

const compose = <const M extends readonly PulsoModule[]>(
  fetch: typeof globalThis.fetch,
  modules: M,
  options: { storage?: ReturnType<typeof memoryStorage> } = {},
) => {
  const client = createClient({
    endpoint: "https://pulso.test",
    publicKey: "pk_test_123",
    storage: options.storage ?? memoryStorage(),
    app: { version: "1.0.0", platform: "ios" },
    fetch,
    modules,
  } as ModularOptions<M>);
  open.push(client);
  return client;
};

describe("config cache and key isolation", () => {
  it("separates the cache and ETag per endpoint, app and environment, never storing the key", async () => {
    const storage = memoryStorage();
    const seen: { key: string; ifNoneMatch?: string }[] = [];
    const fetch = (async (_input: string, init: RequestInit = {}) => {
      const headers = (init.headers ?? {}) as Record<string, string>;
      const key = headers["x-pulso-config-key"] ?? "";
      seen.push({ key, ...(headers["if-none-match"] ? { ifNoneMatch: headers["if-none-match"] } : {}) });
      const dev = key === "pck_dev_aaaa";
      return new Response(JSON.stringify({ version: 1, values: { on: { type: "boolean", value: dev } } }), {
        status: 200,
        headers: { etag: dev ? '"dev-1"' : '"prod-1"' },
      });
    }) as unknown as typeof globalThis.fetch;
    const a = compose(fetch, [config({ configKey: "pck_dev_aaaa", refreshIntervalMs: 0 })], { storage });
    const b = compose(fetch, [config({ configKey: "pck_prod_bbbb", refreshIntervalMs: 0 })], { storage });
    await a.refreshConfig();
    await b.refreshConfig();
    await settle();
    await a.refreshConfig();
    await b.refreshConfig();
    await settle();
    expect(seen.some((call) => call.key === "pck_dev_aaaa" && call.ifNoneMatch === '"dev-1"')).toBe(true);
    expect(seen.some((call) => call.key === "pck_prod_bbbb" && call.ifNoneMatch === '"prod-1"')).toBe(true);
    expect(seen.some((call) => call.key === "pck_dev_aaaa" && call.ifNoneMatch === '"prod-1"')).toBe(false);
    expect(seen.some((call) => call.key === "pck_prod_bbbb" && call.ifNoneMatch === '"dev-1"')).toBe(false);
    const keyA = configCacheKey("https://pulso.test", "pk_test_123", "pck_dev_aaaa");
    const keyB = configCacheKey("https://pulso.test", "pk_test_123", "pck_prod_bbbb");
    expect(keyA).not.toBe(keyB);
    const rawA = (await storage.getItem(keyA)) ?? "";
    const rawB = (await storage.getItem(keyB)) ?? "";
    expect(JSON.parse(rawA).values.on.value).toBe(true);
    expect(JSON.parse(rawB).values.on.value).toBe(false);
    expect(JSON.parse(rawA).etag).toBe('"dev-1"');
    expect(JSON.parse(rawB).etag).toBe('"prod-1"');
    expect(rawA.includes("pck_dev_aaaa")).toBe(false);
    expect(rawB.includes("pck_prod_bbbb")).toBe(false);
    expect(configCacheKey("https://other.test", "pk_test_123", "pck_dev_aaaa")).not.toBe(keyA);
    expect(configCacheKey("https://pulso.test", "pk_other_1", "pck_dev_aaaa")).not.toBe(keyA);
  });

  it("makes no requests when the config key is missing, has the wrong prefix or looks like a secret", async () => {
    const server = fakeServer();
    for (const configKey of ["", "  ", "pck_", "sk_live_abc", "pat_123", "pk_cfg_demo", "pk_test_123", "adm_token"]) {
      const client = compose(server.fetch, [config({ configKey, defaults: { label: "x" }, refreshIntervalMs: 0 })]);
      await client.refreshConfig();
      expect(client.getString("label")).toBe("x");
      expect(client.getValues()).toEqual({ label: "x" });
      client.close();
    }
    expect(server.calls.filter((c) => c.path === "/v1/config")).toHaveLength(0);
  });

  it("keeps defaults and writes no cache or key on a 401 invalid config key", async () => {
    const storage = memoryStorage();
    const server = fakeServer(() => ({ json: { error: "invalid config key" }, status: 401 }));
    const key = "pck_revoked_secret_value";
    const client = compose(server.fetch, [config({ configKey: key, defaults: { label: "fallback" }, refreshIntervalMs: 0 })], {
      storage,
    });
    await client.refreshConfig();
    await settle();
    expect(client.getString("label")).toBe("fallback");
    expect(client.getValues()).toEqual({ label: "fallback" });
    expect(await storage.getItem(configCacheKey("https://pulso.test", "pk_test_123", key))).toBeNull();
    const call = server.calls.find((c) => c.path === "/v1/config");
    expect(call?.headers["x-pulso-config-key"]).toBe(key);
    expect(call?.key).toBeNull();
    expect(call?.url).not.toContain(key);
  });
});
