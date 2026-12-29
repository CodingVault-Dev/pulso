// @vitest-environment happy-dom
import { act, render, screen } from "@testing-library/react";
import { expect, it, vi } from "bun:test";
import { createPulso } from "../src/index.js";
import { createClient, config } from "../src/modules.js";
import { PulsoErrorBoundary, PulsoProvider, useConfig, useConfigValues } from "../src/react.js";
import { fakeServer, options as shared } from "./helpers.js";

it("useConfig answers the default, then the server value, and useConfigValues lists them", async () => {
  const server = fakeServer((path) =>
    path === "/v1/config"
      ? { json: { version: 1, values: { hero: { type: "string", value: "B" }, on: { type: "boolean", value: true } } } }
      : { json: {} },
  );
  const client = createClient({
    ...shared({ fetch: server.fetch }),
    modules: [config({ configKey: "pck_demo", defaults: { hero: "A", on: false } })],
  });
  const View = () => (
    <p>{`${useConfig("hero", "A")}/${String(useConfig("on", false))}/${Object.keys(useConfigValues()).length}`}</p>
  );
  const view = render(
    <PulsoProvider client={client}>
      <View />
    </PulsoProvider>,
  );
  expect(screen.getByText("A/false/2")).toBeTruthy();
  await act(() => client.refreshConfig());
  expect(screen.getByText("B/true/2")).toBeTruthy();
  view.unmount();
  client.close();
});

it("needs the config() module and says so through the error boundary", async () => {
  vi.spyOn(console, "error").mockImplementation(() => {});
  const server = fakeServer((path) => (path === "/v1/flags" ? { json: { flags: {} } } : { json: {} }));
  const client = createPulso(shared({ fetch: server.fetch, debug: true }));
  const Boom = () => <p>{String(useConfig("hero", "A"))}</p>;
  render(
    <PulsoProvider client={client}>
      <PulsoErrorBoundary fallback={<p>Se rompió</p>}>
        <Boom />
      </PulsoErrorBoundary>
    </PulsoProvider>,
  );
  expect(screen.getByText("Se rompió")).toBeTruthy();
  await client.flush();
  expect(server.events().find((e: any) => e.kind === "error")?.message).toContain("config() module");
  client.close();
});
