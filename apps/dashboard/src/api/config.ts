// Remote Config: typed keys, published snapshots per environment and environment-scoped
// keys shown once (apps/server/src/remote-config.ts).

export const CONFIG_ENVS = ["development", "preview", "production"] as const;
export type ConfigEnv = (typeof CONFIG_ENVS)[number];

export const CONFIG_TYPES = ["boolean", "string", "number", "json"] as const;
export type ConfigType = (typeof CONFIG_TYPES)[number];

export type ConfigValue = null | boolean | number | string | ConfigValue[] | { [key: string]: ConfigValue };

/** A key definition, shared by every environment. */
export interface ConfigKey {
  key: string;
  type: ConfigType;
  defaultValue: ConfigValue;
  description?: string;
  archived: boolean;
  revision: number;
  createdAt: number;
  updatedAt: number;
}

/** One key's published value in an environment. */
export interface ConfigSnapshotValue {
  type: ConfigType;
  value: ConfigValue;
  enabled: boolean;
}

/** One published (or historical) version of an environment. */
export interface ConfigSnapshot {
  version: number;
  values: Record<string, ConfigSnapshotValue>;
  message?: string | null;
  createdAt?: number | null;
  rollbackOf?: number;
  /** Present on rollback responses when the restored snapshot contains archived key definitions. */
  archivedKeys?: string[];
}

/** What GET `/config/envs/:env/versions` lists. Entries may omit `values` when they are summaries. */
export interface ConfigVersion {
  version: number;
  values?: Record<string, ConfigSnapshotValue>;
  message?: string | null;
  createdAt?: number;
  rollbackOf?: number;
}

/** What POST `/config/envs/:env/versions` (publish) takes. Only changed fields are sent and merged over the active snapshot. */
export interface ConfigPublishValue {
  value?: ConfigValue;
  enabled?: boolean;
}
export interface ConfigPublishInput {
  values: Record<string, ConfigPublishValue>;
  message?: string;
  expectedVersion?: number;
}

/** What POST `/config/envs/:env/rollback` takes. */
export interface ConfigRollbackInput {
  toVersion: number;
  message?: string;
  expectedVersion?: number;
}

/** A key apps or tools use to read one environment. Its raw key is only returned on creation. */
export interface ConfigEnvKey {
  id: string;
  env: ConfigEnv;
  name: string | null;
  createdAt: number;
  createdBy: string | null;
}

/** Returned once by POST; `key` is shown once and never stored or logged by the dashboard. */
export interface CreatedConfigEnvKey {
  id: string;
  key: string;
  env: ConfigEnv;
  name: string | null;
  createdAt: number;
}

export const configBase = (appId: string) => `/api/apps/${encodeURIComponent(appId)}/config`;
export const configKeysPath = (appId: string) => `${configBase(appId)}/keys`;
export const configKeyPath = (appId: string, key: string) => `${configKeysPath(appId)}/${encodeURIComponent(key)}`;
export const configEnvPath = (appId: string, env: ConfigEnv) => `${configBase(appId)}/envs/${env}`;
export const configActivePath = (appId: string, env: ConfigEnv) => `${configEnvPath(appId, env)}/active`;
export const configVersionsPath = (appId: string, env: ConfigEnv) => `${configEnvPath(appId, env)}/versions`;
export const configVersionPath = (appId: string, env: ConfigEnv, version: number | string) =>
  `${configVersionsPath(appId, env)}/${encodeURIComponent(String(version))}`;
export const configRollbackPath = (appId: string, env: ConfigEnv) => `${configEnvPath(appId, env)}/rollback`;
export const configEnvKeysPath = (appId: string, env: ConfigEnv) => `${configEnvPath(appId, env)}/keys`;
export const configEnvKeyPath = (appId: string, env: ConfigEnv, keyId: string) =>
  `${configEnvKeysPath(appId, env)}/${encodeURIComponent(keyId)}`;

/** Reads a snapshot response, rejecting shapes that cannot be a version. */
export const isConfigSnapshot = (x: unknown): x is ConfigSnapshot => {
  const candidate = x as Partial<ConfigSnapshot> | null;
  return (
    typeof candidate === "object" &&
    candidate !== null &&
    typeof candidate.version === "number" &&
    typeof candidate.values === "object" &&
    candidate.values !== null &&
    !Array.isArray(candidate.values)
  );
};

/** GET `/keys` returns `{ keys: [...] }`; tolerate a bare array from an older server. */
export const keysOf = <T>(data: unknown): T[] => {
  const raw = Array.isArray(data)
    ? data
    : data && typeof data === "object" && Array.isArray((data as { keys?: unknown }).keys)
      ? (data as { keys: unknown[] }).keys
      : [];
  return raw as T[];
};

/** GET `/versions` may return an array or `{ versions: [...] }`. Newest first. */
export const versionsOf = (data: unknown): ConfigVersion[] => {
  const raw = Array.isArray(data)
    ? data
    : data && typeof data === "object" && Array.isArray((data as { versions?: unknown }).versions)
      ? (data as { versions: unknown[] }).versions
      : [];
  return raw
    .filter((item): item is ConfigVersion => typeof (item as ConfigVersion | null)?.version === "number")
    .map((item) => item)
    .sort((a, b) => b.version - a.version);
};
