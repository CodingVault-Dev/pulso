// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "bun:test";
import { createApp } from "../../../apps/server/src/app.ts";
import { type DB, openDb } from "../../../apps/server/src/db.ts";

const ADMIN = "adm_dashboard_config";
let db: DB | null = null;

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  window.location.hash = "";
  db?.close();
  db = null;
});

const click = async (element: HTMLElement) => {
  await act(async () => {
    fireEvent.click(element);
  });
};

it("runs the Remote Config flow through App against the real local server", async () => {
  db = openDb(":memory:");
  const server = createApp(db, { adminToken: ADMIN, publicUrl: "http://localhost" });
  const admin = async (path: string, init: { method?: string; body?: unknown } = {}) => {
    const res = await server.request(path, {
      method: init.method ?? "GET",
      headers: { authorization: `Bearer ${ADMIN}` },
      ...(init.body !== undefined ? { body: JSON.stringify(init.body) } : {}),
    });
    const text = await res.text();
    return { status: res.status, body: text ? JSON.parse(text) : null } as { status: number; body: any };
  };
  const created = (await admin("/api/apps", { method: "POST", body: { name: "Dashboard E2E" } })).body as { id: string };
  await admin(`/api/apps/${created.id}/config/keys`, {
    method: "POST",
    body: { key: "greeting", type: "string", defaultValue: "Hello", description: "Home heading" },
  });
  await admin(`/api/apps/${created.id}/config/keys`, {
    method: "POST",
    body: { key: "hidden", type: "boolean", defaultValue: false },
  });
  await admin(`/api/apps/${created.id}/config/envs/development/versions`, {
    method: "POST",
    body: { values: { greeting: { value: "Hi" }, hidden: { enabled: false } }, message: "Initial" },
  });

  vi.stubGlobal("fetch", async (input: string | URL | Request, init: RequestInit = {}) => {
    const url = new URL(typeof input === "string" ? input : input instanceof URL ? input.href : input.url, "http://localhost");
    const headers = new Headers(init.headers);
    headers.set("authorization", `Bearer ${ADMIN}`);
    return server.request(url.pathname + url.search, { ...init, headers });
  });

  window.location.hash = `#/apps/${created.id}/config`;
  const { App } = await import("../src/App.tsx");
  render(<App />);

  expect(await screen.findByRole("heading", { name: "Remote Config" })).toBeTruthy();
  expect(await screen.findByRole("heading", { name: "Values" })).toBeTruthy();
  const greeting = screen.getByRole("group", { name: /^greeting\b/ });
  const hidden = screen.getByRole("group", { name: /^hidden\b/ });
  await waitFor(() => expect((within(greeting).getByLabelText("Value") as HTMLInputElement).value).toBe("Hi"));
  expect((within(hidden).getByRole("checkbox", { name: /Enabled/ }) as HTMLInputElement).checked).toBe(false);

  fireEvent.change(within(greeting).getByLabelText("Value"), { target: { value: "Hola" } });
  await click(screen.getByRole("button", { name: "Publish changes" }));
  await screen.findByText(/Published version 2 to Development/);

  const active = (await admin(`/api/apps/${created.id}/config/envs/development/active`)).body;
  expect(active).toMatchObject({
    version: 2,
    values: {
      greeting: { type: "string", value: "Hola", enabled: true },
      hidden: { type: "boolean", value: false, enabled: false },
    },
  });
  expect((within(hidden).getByRole("checkbox", { name: /Enabled/ }) as HTMLInputElement).checked).toBe(false);

  await click(screen.getByRole("button", { name: "New environment key" }));
  const dialog = within(screen.getByRole("dialog", { name: "New environment key" }));
  fireEvent.change(dialog.getByLabelText("Name"), { target: { value: "QA" } });
  await click(dialog.getByRole("button", { name: "Create key" }));
  const raw = await dialog.findByText(/^pck_/);
  expect(raw.textContent).toStartWith("pck_");
  const listed = (await admin(`/api/apps/${created.id}/config/envs/development/keys`)).body.keys as {
    id: string;
    name: string;
  }[];
  expect(listed.map((key) => key.name)).toEqual(["QA"]);
  expect(JSON.stringify(listed)).not.toContain(raw.textContent);
});
