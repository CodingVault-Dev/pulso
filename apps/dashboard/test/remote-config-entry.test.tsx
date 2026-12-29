// @vitest-environment happy-dom
import { cleanup, render, screen, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "bun:test";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  window.location.hash = "";
  vi.resetModules();
});

it("opens the Remote Config view from the app hash route with its navigation entry", async () => {
  const { createMock, editor, app } = await import("./remote-config-mock.ts");
  const mock = createMock();
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const path = new URL(String(url), "http://localhost").pathname;
    if (path === "/api/auth/me") return Response.json(editor);
    if (path === "/api/apps") return Response.json([app]);
    return mock.fetch(url, init);
  });
  window.location.hash = "#/apps/app_1/config";
  const { App } = await import("../src/App.tsx");
  render(<App />);

  expect(await screen.findByRole("heading", { name: "Remote Config" })).toBeTruthy();
  const nav = screen.getByRole("navigation", { name: "App sections" });
  expect(within(nav).getByRole("link", { name: "Remote Config", current: "page" }).getAttribute("href")).toBe(
    "#/apps/app_1/config",
  );
  expect(await screen.findByRole("heading", { name: "Values" })).toBeTruthy();
  expect(document.documentElement.lang).toBe("en");
});

it("renders Remote Config in Spanish", async () => {
  localStorage.setItem("pulso:language", "es");
  const { createMock, editor, app } = await import("./remote-config-mock.ts");
  const mock = createMock();
  vi.stubGlobal("fetch", async (url: string, init: RequestInit = {}) => {
    const path = new URL(String(url), "http://localhost").pathname;
    if (path === "/api/auth/me") return Response.json(editor);
    if (path === "/api/apps") return Response.json([app]);
    return mock.fetch(url, init);
  });
  window.location.hash = "#/apps/app_1/config";
  const { App } = await import("../src/App.tsx");
  render(<App />);

  expect(await screen.findByRole("heading", { name: "Configuración remota" })).toBeTruthy();
  expect(await screen.findByRole("heading", { name: "Valores" })).toBeTruthy();
  expect(screen.getByRole("tab", { name: "Desarrollo" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Historial" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Claves del entorno" })).toBeTruthy();
  expect(screen.getByRole("heading", { name: "Claves de configuración" })).toBeTruthy();
  expect(document.documentElement.lang).toBe("es");
});
