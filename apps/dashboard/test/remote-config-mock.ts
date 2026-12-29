import type { AppInfo, ConfigEnv, ConfigEnvKey, ConfigKey, ConfigSnapshot, ConfigVersion, Principal } from "../src/api.ts";

export const editor: Principal = {
  kind: "member",
  id: "self",
  name: "Self",
  email: "self@example.invalid",
  role: "editor",
  permissions: ["read", "write"],
  appIds: null,
};
export const viewer: Principal = { ...editor, role: "viewer", permissions: ["read"] };

export const app: AppInfo = {
  id: "app_1",
  name: "Demo",
  publicKey: "pk_demo",
  createdAt: 0,
  revenueCat: { webhookUrl: "https://example.invalid/hook", authorizationHeader: null, signingSecretConfigured: false },
};

export const KEYS: ConfigKey[] = [
  {
    key: "greeting",
    type: "string",
    defaultValue: "Hello",
    description: "Heading on home",
    archived: false,
    revision: 1,
    createdAt: 0,
    updatedAt: 0,
  },
  {
    key: "max_items",
    type: "number",
    defaultValue: 10,
    archived: false,
    revision: 1,
    createdAt: 0,
    updatedAt: 0,
  },
  {
    key: "show_banner",
    type: "boolean",
    defaultValue: false,
    archived: false,
    revision: 1,
    createdAt: 0,
    updatedAt: 0,
  },
  {
    key: "theme",
    type: "json",
    defaultValue: { mode: "light", contrast: true },
    archived: false,
    revision: 1,
    createdAt: 0,
    updatedAt: 0,
  },
];

export const DEV_ACTIVE: ConfigSnapshot = {
  version: 4,
  message: "Release 4",
  createdAt: Date.UTC(2026, 11, 20),
  values: {
    greeting: { type: "string", value: "Hi", enabled: true },
    max_items: { type: "number", value: 12, enabled: true },
    show_banner: { type: "boolean", value: false, enabled: true },
    theme: { type: "json", value: { mode: "dark", contrast: true }, enabled: true },
  },
};

const DEV_V3: ConfigSnapshot = {
  version: 3,
  message: "Release 3",
  createdAt: Date.UTC(2026, 11, 19),
  values: {
    greeting: { type: "string", value: "Hey", enabled: true },
    max_items: { type: "number", value: 12, enabled: true },
    theme: { type: "json", value: { mode: "dark", contrast: true }, enabled: true },
  },
};

const DEV_V2: ConfigSnapshot = {
  version: 2,
  message: "Release 2",
  createdAt: Date.UTC(2026, 11, 18),
  values: {
    greeting: { type: "string", value: "Hello", enabled: false },
    max_items: { type: "number", value: 8, enabled: true },
    show_banner: { type: "boolean", value: true, enabled: true },
    theme: { type: "json", value: { mode: "light", contrast: true }, enabled: true },
  },
};

export interface Call {
  method: string;
  path: string;
  body: any;
}

export interface MockEnv {
  active: ConfigSnapshot;
  versions: ConfigVersion[];
  snapshots: Record<number, ConfigSnapshot>;
  envKeys: ConfigEnvKey[];
  nextVersion: number;
}

export interface MockState {
  keys: ConfigKey[];
  envs: Record<ConfigEnv, MockEnv>;
  override: ((call: Call) => Response | Promise<Response> | undefined) | null;
}

const copy = <T>(value: T): T => JSON.parse(JSON.stringify(value)) as T;
const now = () => Date.UTC(2026, 11, 21);

const summary = ({ version, message, createdAt, rollbackOf }: ConfigSnapshot): ConfigVersion => ({
  version,
  message,
  createdAt,
  ...(rollbackOf !== undefined ? { rollbackOf } : {}),
});

export const createMock = () => {
  let sequence = 0;
  const state: MockState = {
    keys: copy(KEYS),
    envs: {
      development: {
        active: copy(DEV_ACTIVE),
        versions: [summary(DEV_ACTIVE), summary(DEV_V3), summary(DEV_V2)],
        snapshots: { 4: copy(DEV_ACTIVE), 3: copy(DEV_V3), 2: copy(DEV_V2) },
        envKeys: [
          {
            id: "ck_1",
            env: "development",
            name: "iOS dev",
            createdAt: Date.UTC(2026, 11, 18),
            createdBy: "self",
          },
        ],
        nextVersion: 5,
      },
      preview: {
        active: { version: 1, message: "Initial", createdAt: Date.UTC(2026, 11, 17), values: {} },
        versions: [{ version: 1, message: "Initial", createdAt: Date.UTC(2026, 11, 17) }],
        snapshots: { 1: { version: 1, values: {} } },
        envKeys: [],
        nextVersion: 2,
      },
      production: {
        active: copy(DEV_ACTIVE),
        versions: [summary(DEV_ACTIVE)],
        snapshots: { 4: copy(DEV_ACTIVE) },
        envKeys: [],
        nextVersion: 5,
      },
    },
    override: null,
  };
  const calls: Call[] = [];

  const publish = (env: MockEnv, body: any) => {
    if (body.expectedVersion !== undefined && body.expectedVersion !== env.active.version)
      return Response.json(
        { error: "Configuration changed since you opened this", currentVersion: env.active.version },
        { status: 409 },
      );
    for (const key of Object.keys(body.values ?? {})) {
      const definition = state.keys.find((k) => k.key === key);
      if (!definition) return Response.json({ error: `Unknown config key: ${key}` }, { status: 400 });
      if (definition.archived) return Response.json({ error: `Config key ${key} is archived` }, { status: 400 });
    }
    const values: ConfigSnapshot["values"] = {};
    for (const definition of state.keys) {
      if (definition.archived) continue;
      const prior = env.active.values[definition.key];
      const patch = body.values?.[definition.key];
      values[definition.key] = {
        type: definition.type,
        value: patch?.value !== undefined ? patch.value : (prior?.value ?? definition.defaultValue),
        enabled: patch?.enabled !== undefined ? patch.enabled : (prior?.enabled ?? true),
      };
    }
    const snapshot: ConfigSnapshot = {
      version: env.nextVersion++,
      values,
      message: body.message?.trim() || null,
      createdAt: now(),
    };
    env.active = snapshot;
    env.snapshots[snapshot.version] = copy(snapshot);
    env.versions.unshift(summary(snapshot));
    return Response.json(snapshot, { status: 201 });
  };

  const patchKey = (existing: ConfigKey, body: any) => {
    if (body.expectedRevision !== undefined && body.expectedRevision !== existing.revision)
      return Response.json(
        { error: "Config key changed since you opened it", currentRevision: existing.revision },
        { status: 409 },
      );
    if (body.type !== undefined && body.type !== existing.type)
      return Response.json({ error: "Config key type is immutable" }, { status: 400 });
    const nextDefault = body.defaultValue !== undefined ? body.defaultValue : existing.defaultValue;
    const description =
      body.description !== undefined
        ? body.description === null || String(body.description).trim() === ""
          ? undefined
          : String(body.description)
        : existing.description;
    const archived = body.archived !== undefined ? Boolean(body.archived) : existing.archived;
    const changed =
      JSON.stringify(nextDefault) !== JSON.stringify(existing.defaultValue) ||
      description !== existing.description ||
      archived !== existing.archived;
    if (changed) {
      existing.defaultValue = nextDefault;
      if (description === undefined) delete existing.description;
      else existing.description = description;
      existing.archived = archived;
      existing.revision += 1;
      existing.updatedAt = now();
    }
    return Response.json(existing);
  };

  const handle = async (url: string, init: RequestInit = {}) => {
    const path = new URL(String(url), "http://localhost").pathname;
    const method = init.method ?? "GET";
    const body = typeof init.body === "string" ? JSON.parse(init.body) : undefined;
    const call = { method, path, body };
    calls.push(call);
    if (state.override) {
      const answer = await state.override(call);
      if (answer) return answer;
    }
    if (path === "/api/apps/app_1" && method === "GET") return Response.json(app);
    if (path === "/api/apps/app_1/config/keys") {
      if (method === "GET") return Response.json({ keys: state.keys });
      if (method === "POST") {
        if (state.keys.some((k) => k.key === body.key)) return Response.json({ error: "duplicate" }, { status: 409 });
        const created: ConfigKey = {
          ...body,
          archived: false,
          revision: 1,
          createdAt: now(),
          updatedAt: now(),
        };
        state.keys.push(created);
        return Response.json(created, { status: 201 });
      }
    }
    const keyMatch = /^\/api\/apps\/app_1\/config\/keys\/([^/]+)$/.exec(path);
    if (keyMatch && method === "PATCH") {
      const name = decodeURIComponent(keyMatch[1]!);
      const existing = state.keys.find((k) => k.key === name);
      if (!existing) return Response.json({ error: "not found" }, { status: 404 });
      return patchKey(existing, body);
    }
    const envMatch = /^\/api\/apps\/app_1\/config\/envs\/(development|preview|production)(?:\/(.*))?$/.exec(path);
    if (!envMatch) return Response.json({ error: "not found" }, { status: 404 });
    const envName = envMatch[1] as ConfigEnv;
    const env = state.envs[envName];
    const rest = envMatch[2] ?? "";
    if (rest === "active" && method === "GET") return Response.json(env.active);
    if (rest === "versions" && method === "GET") return Response.json({ versions: env.versions });
    if (rest === "versions" && method === "POST") return publish(env, body);
    const versionMatch = /^versions\/([^/]+)$/.exec(rest);
    if (versionMatch && method === "GET") {
      const version = Number(decodeURIComponent(versionMatch[1]!));
      if (version === 0) return Response.json({ version: 0, values: {}, message: null, createdAt: null });
      const snapshot = env.snapshots[version];
      return snapshot ? Response.json(snapshot) : Response.json({ error: "not found" }, { status: 404 });
    }
    if (rest === "rollback" && method === "POST") {
      if (body.expectedVersion !== undefined && body.expectedVersion !== env.active.version)
        return Response.json(
          { error: "Configuration changed since you opened this", currentVersion: env.active.version },
          { status: 409 },
        );
      const target = body.toVersion === 0 ? { version: 0, values: {} } : env.snapshots[body.toVersion];
      if (!target) return Response.json({ error: "not found" }, { status: 404 });
      const archivedKeys = Object.keys(target.values)
        .filter((key) => state.keys.some((definition) => definition.key === key && definition.archived))
        .sort();
      const snapshot: ConfigSnapshot = {
        version: env.nextVersion++,
        values: copy(target.values),
        message: body.message?.trim() || null,
        createdAt: now(),
        rollbackOf: body.toVersion,
      };
      env.active = snapshot;
      env.snapshots[snapshot.version] = copy(snapshot);
      env.versions.unshift(summary(snapshot));
      return Response.json({ ...snapshot, ...(archivedKeys.length ? { archivedKeys } : {}) }, { status: 201 });
    }
    if (rest === "keys" && method === "GET") return Response.json({ keys: env.envKeys });
    if (rest === "keys" && method === "POST") {
      const seq = ++sequence;
      const id = `ck_${seq + 1}`;
      const createdAt = now();
      const name = typeof body?.name === "string" && body.name.trim() ? body.name.trim() : null;
      const key: ConfigEnvKey = { id, env: envName, name, createdAt, createdBy: "self" };
      env.envKeys.push(key);
      return Response.json({ id, key: `pck_test_${seq}`, env: envName, name, createdAt }, { status: 201 });
    }
    const envKeyMatch = /^keys\/([^/]+)$/.exec(rest);
    if (envKeyMatch && method === "DELETE") {
      const id = decodeURIComponent(envKeyMatch[1]!);
      env.envKeys = env.envKeys.filter((k) => k.id !== id);
      return new Response(null, { status: 204 });
    }
    return Response.json({ error: "not found" }, { status: 404 });
  };

  return { calls, state, fetch: handle };
};
