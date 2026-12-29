import { beforeEach, describe, expect, it } from "bun:test";
import { createApp } from "../src/app.ts";
import { type DB, openDb } from "../src/db.ts";

const ADMIN = "adm_test";
let db: DB;
let app: ReturnType<typeof createApp>;
let clock = 1_000_000;

const api = async (path: string, init: { method?: string; body?: unknown } = {}) => {
  const res = await app.request(path, {
    method: init.method ?? "GET",
    headers: { authorization: `Bearer ${ADMIN}` },
    ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
  });
  const text = await res.text();
  return { status: res.status, body: text ? JSON.parse(text) : null } as { status: number; body: any };
};

const sdkConfig = (key: string) => app.request("/v1/config", { headers: { "x-pulso-config-key": key } });
const createAppRecord = async (name = "Config App") => {
  const res = await api("/api/apps", { method: "POST", body: { name } });
  expect(res.status).toBe(201);
  return res.body as { id: string; publicKey: string };
};
const base = (appId: string, env = "dev") => `/api/apps/${appId}/config/envs/${env}`;
const keysPath = (appId: string) => `/api/apps/${appId}/config/keys`;
const createKey = async (appId: string, body: Record<string, unknown>) => {
  const res = await api(keysPath(appId), { method: "POST", body });
  expect(res.status).toBe(201);
  return res.body as { key: string; revision: number; type: string };
};
const publish = (appId: string, env: string, body: Record<string, unknown>) =>
  api(`${base(appId, env)}/versions`, { method: "POST", body });

beforeEach(() => {
  clock += 100_000;
  db = openDb(":memory:");
  app = createApp(db, { adminToken: ADMIN, publicUrl: "https://pulso.example.com", now: () => clock });
});

describe("merge publishing and app isolation", () => {
  it("merges publishes over the active snapshot: new keys use defaults, untouched values and disabled entries stay", async () => {
    const a = await createAppRecord("Merge");
    await createKey(a.id, { key: "a", type: "number", defaultValue: 1 });
    await createKey(a.id, { key: "b", type: "boolean", defaultValue: true });
    await createKey(a.id, { key: "c", type: "string", defaultValue: "default" });
    await createKey(a.id, { key: "off", type: "string", defaultValue: "disabled-value" });
    await createKey(a.id, { key: "archived", type: "string", defaultValue: "gone", archived: true });

    const v1 = await publish(a.id, "dev", {
      values: {
        a: { value: 10 },
        off: { enabled: false },
      },
    });
    expect(v1.status).toBe(201);
    expect(v1.body.values).toEqual({
      a: { type: "number", value: 10, enabled: true },
      b: { type: "boolean", value: true, enabled: true },
      c: { type: "string", value: "default", enabled: true },
      off: { type: "string", value: "disabled-value", enabled: false },
    });
    expect(v1.body.values.archived).toBeUndefined();

    // Changing a key definition does not rewrite an already published value.
    await api(`${keysPath(a.id)}/a`, { method: "PATCH", body: { defaultValue: 99 } });
    await createKey(a.id, { key: "later", type: "number", defaultValue: 42 });

    const v2 = await publish(a.id, "dev", { values: { c: { value: "changed" } } });
    expect(v2.status).toBe(201);
    expect(v2.body.values).toEqual({
      a: { type: "number", value: 10, enabled: true },
      b: { type: "boolean", value: true, enabled: true },
      c: { type: "string", value: "changed", enabled: true },
      later: { type: "number", value: 42, enabled: true },
      off: { type: "string", value: "disabled-value", enabled: false },
    });

    // An empty patch keeps every active entry exactly as it was, including disabled ones.
    const v3 = await publish(a.id, "dev", { values: {} });
    expect(v3.status).toBe(201);
    expect(v3.body.values).toEqual(v2.body.values);

    // Archiving only removes the key from new snapshots; old snapshots keep it.
    await api(`${keysPath(a.id)}/b`, { method: "PATCH", body: { archived: true } });
    expect((await publish(a.id, "dev", { values: { b: { value: false } } })).status).toBe(400);
    const v4 = await publish(a.id, "dev", { values: {} });
    expect(v4.body.values.b).toBeUndefined();
    expect((await api(`${base(a.id)}/versions/1`)).body.values.b).toEqual({
      type: "boolean",
      value: true,
      enabled: true,
    });
    // Entries disabled in an earlier publish stay disabled even if the key definition changes.
    await api(`${keysPath(a.id)}/off`, { method: "PATCH", body: { defaultValue: "new-default" } });
    const v5 = await publish(a.id, "dev", { values: {} });
    expect(v5.body.values.off).toEqual({ type: "string", value: "disabled-value", enabled: false });
    expect(v5.body.values.later).toEqual({ type: "number", value: 42, enabled: true });
  });

  it("deletes Remote Config rows with their app without touching another app or flags", async () => {
    const a = await createAppRecord("Delete A");
    const b = await createAppRecord("Delete B");
    for (const target of [a, b]) {
      await createKey(target.id, { key: "x", type: "string", defaultValue: "v" });
      await publish(target.id, "dev", { values: { x: { value: target.id } } });
      await api(`${base(target.id)}/keys`, { method: "POST", body: { name: "client" } });
      await api(`/api/apps/${target.id}/flags/f`, { method: "PUT", body: { type: "boolean", defaultValue: true } });
    }
    expect((await api(`/api/apps/${a.id}`, { method: "DELETE" })).status).toBe(204);
    const counts = (appId: string) => ({
      keys: (db.prepare("SELECT COUNT(*) n FROM config_keys WHERE app_id = ?").get(appId) as { n: number }).n,
      envs: (db.prepare("SELECT COUNT(*) n FROM config_envs WHERE app_id = ?").get(appId) as { n: number }).n,
      versions: (db.prepare("SELECT COUNT(*) n FROM config_versions WHERE app_id = ?").get(appId) as { n: number }).n,
      publicKeys: (db.prepare("SELECT COUNT(*) n FROM config_public_keys WHERE app_id = ?").get(appId) as { n: number }).n,
      flags: (db.prepare("SELECT COUNT(*) n FROM flags WHERE app_id = ?").get(appId) as { n: number }).n,
    });
    expect(counts(a.id)).toEqual({ keys: 0, envs: 0, versions: 0, publicKeys: 0, flags: 0 });
    expect(counts(b.id)).toEqual({ keys: 1, envs: 1, versions: 1, publicKeys: 1, flags: 1 });
    const bKey = await api(`${base(b.id)}/keys`, { method: "POST", body: {} });
    expect((await publish(b.id, "dev", { values: { x: { value: "still" } } })).status).toBe(201);
    expect((await sdkConfig(bKey.body.key)).status).toBe(200);
  });
});
