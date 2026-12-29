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

const base = (appId: string, env = "dev") => `/api/apps/${appId}/config/envs/${env}`;
const keysPath = (appId: string) => `/api/apps/${appId}/config/keys`;
const createKey = async (appId: string, body: Record<string, unknown>) => {
  const res = await api(keysPath(appId), { method: "POST", body });
  expect(res.status).toBe(201);
  return res.body as { key: string };
};
const publish = (appId: string, env: string, body: Record<string, unknown>) =>
  api(`${base(appId, env)}/versions`, { method: "POST", body });
const auditEntries = async () =>
  (await api("/api/audit?action=config&limit=200")).body.entries as {
    action: string;
    target: string;
    details: any;
  }[];

beforeEach(async () => {
  clock += 100_000;
  db = openDb(":memory:");
  app = createApp(db, { adminToken: ADMIN, publicUrl: "https://pulso.example.com", now: () => clock });
});

describe("concurrency, rollback and transactional errors", () => {
  it("serializes concurrent publishes with expectedVersion and appends rollbacks", async () => {
    const a = (await api("/api/apps", { method: "POST", body: { name: "Concurrency" } })).body as { id: string };
    await createKey(a.id, { key: "n", type: "number", defaultValue: 0 });
    await createKey(a.id, { key: "off", type: "string", defaultValue: "x" });

    const [r1, r2] = await Promise.all([
      publish(a.id, "dev", { values: { n: { value: 1 } }, expectedVersion: 0 }),
      publish(a.id, "dev", { values: { n: { value: 2 } }, expectedVersion: 0 }),
    ]);
    expect([r1.status, r2.status].sort()).toEqual([201, 409]);
    const conflict = r1.status === 409 ? r1 : r2;
    expect(conflict.body).toMatchObject({ error: "Configuration changed since you opened it", currentVersion: 1 });
    const active = (await api(`${base(a.id)}/active`)).body;
    expect(active.version).toBe(1);
    expect((await api(`${base(a.id)}/versions`)).body.versions).toHaveLength(1);

    const v2 = await publish(a.id, "dev", { values: { n: { value: 2 }, off: { enabled: false } }, expectedVersion: 1 });
    expect(v2.status).toBe(201);
    const staleRollback = await api(`${base(a.id)}/rollback`, {
      method: "POST",
      body: { toVersion: 1, expectedVersion: 1 },
    });
    expect(staleRollback.status).toBe(409);
    expect(staleRollback.body.currentVersion).toBe(2);

    const rolled = await api(`${base(a.id)}/rollback`, {
      method: "POST",
      body: { toVersion: 1, message: "back to one" },
    });
    expect(rolled.status).toBe(201);
    expect(rolled.body).toMatchObject({
      version: 3,
      message: "back to one",
      rollbackOf: 1,
      values: { n: { type: "number", value: 1, enabled: true }, off: { type: "string", value: "x", enabled: true } },
    });
    expect(rolled.body.archivedKeys).toBeUndefined();
    expect((await api(`${base(a.id)}/versions/2`)).body.values.n.value).toBe(2);
    expect((await api(`${base(a.id)}/versions/3`)).body.rollbackOf).toBe(1);
    expect((await api(`${base(a.id)}/versions`)).body.versions.map((v: any) => v.version)).toEqual([3, 2, 1]);
    expect((await api(`${base(a.id)}/active`)).body.version).toBe(3);

    const empty = await api(`${base(a.id)}/rollback`, { method: "POST", body: { toVersion: 0 } });
    expect(empty.status).toBe(201);
    expect(empty.body).toMatchObject({ version: 4, values: {}, rollbackOf: 0 });
    expect((await api(`${base(a.id)}/active`)).body).toMatchObject({ version: 4, values: {} });

    const before = (db.prepare("SELECT COUNT(*) n FROM config_versions").get() as { n: number }).n;
    expect((await api(`${base(a.id)}/rollback`, { method: "POST", body: { toVersion: 99 } })).status).toBe(404);
    expect((db.prepare("SELECT COUNT(*) n FROM config_versions").get() as { n: number }).n).toBe(before);
    const audit = await auditEntries();
    expect(audit.filter((e) => e.action === "config.rollback")).toHaveLength(2);
  });

  it("restores an exact snapshot on rollback and reports archived keys without mutating history", async () => {
    const a = (await api("/api/apps", { method: "POST", body: { name: "Rollback archived" } })).body as { id: string };
    await createKey(a.id, { key: "old", type: "string", defaultValue: "default" });
    await createKey(a.id, { key: "live", type: "string", defaultValue: "live-default" });
    const v1 = await publish(a.id, "dev", { values: { old: { value: "old-v1" }, live: { enabled: false } } });
    expect(v1.status).toBe(201);
    await api(`${keysPath(a.id)}/old`, { method: "PATCH", body: { archived: true } });
    const v2 = await publish(a.id, "dev", { values: { live: { value: "live-v2", enabled: true } } });
    expect(v2.body.values.old).toBeUndefined();

    const rolled = await api(`${base(a.id)}/rollback`, { method: "POST", body: { toVersion: 1, expectedVersion: 2 } });
    expect(rolled.status).toBe(201);
    expect(rolled.body).toMatchObject({
      version: 3,
      rollbackOf: 1,
      archivedKeys: ["old"],
      values: {
        old: { type: "string", value: "old-v1", enabled: true },
        live: { type: "string", value: "live-default", enabled: false },
      },
    });
    expect((await api(`${base(a.id)}/versions/1`)).body.values.old.value).toBe("old-v1");
    expect((await api(`${base(a.id)}/versions/2`)).body.values.old).toBeUndefined();
    expect((await api(`${base(a.id)}/active`)).body).toMatchObject({
      version: 3,
      rollbackOf: 1,
      values: { old: { value: "old-v1" }, live: { value: "live-default", enabled: false } },
    });

    // Publishing after a rollback excludes the archived key again, preserving the other restored value/state.
    const v4 = await publish(a.id, "dev", { values: {} });
    expect(v4.body.values).toEqual({ live: { type: "string", value: "live-default", enabled: false } });
    expect((await api(`${base(a.id)}/versions/3`)).body.values.old.value).toBe("old-v1");
    const audit = await auditEntries();
    const rollback = audit.find((entry) => entry.action === "config.rollback");
    expect(rollback?.details).toMatchObject({ toVersion: 1, archivedKeys: ["old"] });
  });

  it("rolls back snapshot and audit together when the audit insert fails", async () => {
    const a = (await api("/api/apps", { method: "POST", body: { name: "Atomic" } })).body as { id: string };
    await createKey(a.id, { key: "x", type: "string", defaultValue: "a" });
    expect((await publish(a.id, "dev", { values: { x: { value: "one" } } })).status).toBe(201);
    const beforeVersions = (db.prepare("SELECT COUNT(*) n FROM config_versions").get() as { n: number }).n;
    const beforeAudit = (await auditEntries()).length;
    db.exec(
      "CREATE TRIGGER fail_config_audit BEFORE INSERT ON audit_log WHEN NEW.action = 'config.publish' BEGIN SELECT RAISE(ABORT, 'audit unavailable'); END;",
    );
    let status: number;
    try {
      const failed = await publish(a.id, "dev", { values: { x: { value: "two" } } });
      status = failed.status;
    } catch {
      status = 500;
    }
    expect(status).toBeGreaterThanOrEqual(500);
    expect((db.prepare("SELECT COUNT(*) n FROM config_versions").get() as { n: number }).n).toBe(beforeVersions);
    expect((await auditEntries()).length).toBe(beforeAudit);
    expect((await api(`${base(a.id)}/active`)).body).toMatchObject({
      version: 1,
      values: { x: { type: "string", value: "one", enabled: true } },
    });
  });
});
