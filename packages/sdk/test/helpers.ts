import { memoryStorage } from "../src/index.js";

export interface Call {
  url: string;
  path: string;
  method: string;
  key: string | null;
  headers: Record<string, string>;
  contentType: string | undefined;
  body: any;
}

export interface FakeReply {
  status?: number;
  json?: unknown;
  text?: string;
  headers?: Record<string, string>;
}

/** Fake server: `handler` decides the response for each request. POST bodies arrive parsed, GET ones as null. */
export const fakeServer = (
  handler: (path: string, body: any, method: string) => FakeReply | "network-error" = () => ({
    json: { ok: true },
  }),
) => {
  const calls: Call[] = [];
  const fetch = (async (input: string, init: RequestInit) => {
    const u = new URL(input);
    const raw = init.body === undefined ? null : String(init.body);
    const body = raw === null ? null : JSON.parse(raw);
    const headers = (init.headers ?? {}) as Record<string, string>;
    const call = {
      url: input,
      path: u.pathname,
      method: init.method ?? "GET",
      key: u.searchParams.get("key"),
      headers,
      contentType: headers["content-type"],
      body,
    };
    calls.push(call);
    const r = handler(u.pathname, body, call.method);
    if (r === "network-error") throw new TypeError("Failed to fetch");
    const status = r.status ?? 200;
    const text = r.text ?? (r.json === undefined ? "" : JSON.stringify(r.json));
    return new Response(status === 204 ? null : text, { status, ...(r.headers ? { headers: r.headers } : {}) });
  }) as unknown as typeof globalThis.fetch;
  const events = () => calls.filter((c) => c.path === "/v1/ingest").flatMap((c) => c.body.events);
  return { fetch, calls, events };
};

export const options = (extra: Record<string, unknown> = {}) => ({
  endpoint: "https://pulso.test",
  publicKey: "pk_test_123",
  storage: memoryStorage(),
  refreshIntervalMs: 0,
  captureUnhandled: false,
  app: { version: "1.2.0", platform: "ios" },
  ...extra,
});
