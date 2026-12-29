// The config module: values the dashboard publishes per app and environment, read with typed getters.
// Opt-in and separate from flags: clients without it make no config requests.
import type { PulsoModule } from "../compose.js";
import {
  type ConfigDefaults,
  type ConfigJson,
  type ConfigValue,
  type RegisteredConfig,
  type WidenConfig,
  configCacheKey,
  createConfigStore,
  readBoolean,
  readJson,
  readNumber,
  readString,
  readValue,
} from "../config.js";
import { secretPrefix } from "../disabled.js";
import { unref } from "../util.js";

/** Keys whose default is a boolean, or every key when the defaults are not a literal record. */
type BooleanKeys<C extends ConfigDefaults> = {
  [K in keyof C & string]: C[K] extends boolean ? K : never;
}[keyof C & string];
type StringKeys<C extends ConfigDefaults> = {
  [K in keyof C & string]: C[K] extends string ? K : never;
}[keyof C & string];
type NumberKeys<C extends ConfigDefaults> = {
  [K in keyof C & string]: C[K] extends number ? K : never;
}[keyof C & string];
type JsonKeys<C extends ConfigDefaults> = {
  [K in keyof C & string]: C[K] extends ConfigJson ? K : never;
}[keyof C & string];

/** Any key when the defaults are a wide record, only the fitting keys when they are literal. */
type FittingKeys<C extends ConfigDefaults, Fitting> = Fitting | (string extends keyof C ? string : never);

export interface GetConfigValue<C extends ConfigDefaults> {
  <K extends keyof C & string>(key: K): string extends keyof C ? ConfigValue | undefined : WidenConfig<C[K]>;
  <K extends keyof C & string, T extends ConfigValue>(key: K, fallback: T): WidenConfig<T>;
}

export interface ConfigApi<C extends ConfigDefaults = RegisteredConfig> {
  /** The value for `key`: the server's, else the default; `undefined` when neither has it. */
  getValue: GetConfigValue<C>;
  /** The boolean for `key`: the server's, else `fallback` or the default, else `false`. Never throws. */
  getBoolean: (key: FittingKeys<C, BooleanKeys<C>>, fallback?: boolean) => boolean;
  /** The string for `key`: the server's, else `fallback` or the default, else `""`. Never throws. */
  getString: (key: FittingKeys<C, StringKeys<C>>, fallback?: string) => string;
  /** The number for `key`: the server's, else `fallback` or the default, else `0`. Never throws. */
  getNumber: (key: FittingKeys<C, NumberKeys<C>>, fallback?: number) => number;
  /** The JSON value for `key`: the server's, else `fallback` or the default, else `undefined`. Never throws. */
  getJson: {
    <K extends FittingKeys<C, JsonKeys<C>>>(key: K): string extends keyof C ? ConfigJson | undefined : WidenConfig<C[K]>;
    <K extends FittingKeys<C, JsonKeys<C>>, T extends ConfigJson>(key: K, fallback: T): T;
  };
  /** Every value: the defaults overlaid with what the server published. */
  getValues: () => Readonly<ConfigDefaults>;
  /** Observe changes: a refresh or a cache reload. Returns the function that stops it. */
  onConfigChange: (listener: () => void) => () => void;
  /** Ask the server again now, even when a refresh just happened. Never rejects. */
  refreshConfig: () => Promise<void>;
}

export interface ConfigOptions<C extends ConfigDefaults = ConfigDefaults> {
  /**
   * The app/environment public config key (`pck_…`), created in Remote Config and shown once.
   * Never an admin token, app public key or secret key: anything without the `pck_` prefix makes no requests.
   */
  configKey: string;
  /** Local values used until the first fetch and whenever the server has none for the key. */
  defaults?: C;
  /**
   * Milliseconds between automatic refreshes (startup, foreground, connectivity) and between polls.
   * Defaults to five minutes; zero polls never and refreshes on every automatic trigger.
   */
  refreshIntervalMs?: number;
}

/** Remote config: defaults first, then cached values, then the server's. Opt-in, next to `flags()`. */
export const config = <C extends ConfigDefaults = RegisteredConfig>(
  options: ConfigOptions<C>,
): PulsoModule<"config", ConfigApi<C>> => {
  const defaults = { ...(options.defaults ?? {}) } as ConfigDefaults;
  /** What a client without a usable config key gets: the defaults, and nothing on the network. */
  const offline = (): ConfigApi<C> => ({
    getValue: ((key: string, fallback?: ConfigValue) => readValue({}, defaults, key, fallback)) as GetConfigValue<C>,
    getBoolean: ((key: string, fallback?: boolean) => readBoolean({}, defaults, key, fallback)) as ConfigApi<C>["getBoolean"],
    getString: ((key: string, fallback?: string) => readString({}, defaults, key, fallback)) as ConfigApi<C>["getString"],
    getNumber: ((key: string, fallback?: number) => readNumber({}, defaults, key, fallback)) as ConfigApi<C>["getNumber"],
    getJson: ((key: string, fallback?: ConfigJson) => readJson({}, defaults, key, fallback)) as ConfigApi<C>["getJson"],
    getValues: () => defaults,
    onConfigChange: () => () => undefined,
    refreshConfig: () => Promise.resolve(),
  });
  return {
    name: "config",
    consents: [],
    options: {},
    inert: offline,
    setup: ({ core, ready }) => {
      const { transport, writer, state, log, endpoint, options: merged, cleanups } = core;
      const configKey = options.configKey.trim();
      const usable = configKey.startsWith("pck_") && configKey.length > 4 && !secretPrefix(configKey);
      if (!usable) {
        log("config disabled: the config key is missing or does not start with pck_");
        return { api: offline(), refresh: () => Promise.resolve(), close: () => undefined };
      }
      const cacheKey = configCacheKey(endpoint, merged.publicKey ?? "", configKey);
      const interval = options.refreshIntervalMs ?? 5 * 60_000;
      const store = createConfigStore({
        defaults,
        transport,
        writer,
        cacheKey,
        configKey,
        ready,
        isClosed: () => state.closed,
        throttleMs: interval,
        log,
      });
      if (interval > 0) {
        const timer = unref(setInterval(() => void store.refresh(true), interval));
        cleanups.push(() => clearInterval(timer));
      }
      return {
        api: {
          getValue: ((key: string, fallback?: ConfigValue) =>
            readValue(store.get(), defaults, key, fallback)) as GetConfigValue<C>,
          getBoolean: ((key: string, fallback?: boolean) =>
            readBoolean(store.get(), defaults, key, fallback)) as ConfigApi<C>["getBoolean"],
          getString: ((key: string, fallback?: string) =>
            readString(store.get(), defaults, key, fallback)) as ConfigApi<C>["getString"],
          getNumber: ((key: string, fallback?: number) =>
            readNumber(store.get(), defaults, key, fallback)) as ConfigApi<C>["getNumber"],
          getJson: ((key: string, fallback?: ConfigJson) =>
            readJson(store.get(), defaults, key, fallback)) as ConfigApi<C>["getJson"],
          getValues: () => store.getValues(),
          onConfigChange: (listener) => store.subscribe(listener),
          refreshConfig: () => store.refresh(true),
        } as ConfigApi<C>,
        cache: { key: cacheKey, load: (cached) => store.load(cached) },
        refresh: () => store.refresh(),
        close: store.clearListeners,
      };
    },
  };
};
