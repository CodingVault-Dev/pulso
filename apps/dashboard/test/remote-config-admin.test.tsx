// @vitest-environment happy-dom
import { act, cleanup, fireEvent, render, screen, waitFor, within } from "@testing-library/react";
import { afterEach, expect, it, vi } from "bun:test";
import type { Principal } from "../src/api.ts";
import { AppView } from "../src/AppView.tsx";
import { AccessProvider } from "../src/session.tsx";
import { createMock, editor, viewer } from "./remote-config-mock.ts";

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
  vi.restoreAllMocks();
  localStorage.clear();
  sessionStorage.clear();
  window.location.hash = "";
});

const click = async (element: HTMLElement) => {
  await act(async () => {
    fireEvent.click(element);
  });
};

const open = async (who: Principal = editor, mock = createMock()) => {
  vi.stubGlobal("fetch", mock.fetch);
  render(
    <AccessProvider principal={who}>
      <AppView appId="app_1" tab="config" sub={[]} />
    </AccessProvider>,
  );
  await screen.findByRole("heading", { name: "Values" });
  return mock;
};

const keyField = (key: string) => screen.getByRole("group", { name: new RegExp(`^${key}\\b`) });

it("creates, validates, edits, archives and restores config key definitions", async () => {
  const mock = await open();
  await click(screen.getByRole("button", { name: "New config key" }));
  const dialog = within(screen.getByRole("dialog", { name: "New config key" }));
  const keyInput = dialog.getByLabelText("Key") as HTMLInputElement;

  await click(dialog.getByRole("button", { name: "Create key" }));
  expect(dialog.getByRole("alert").textContent).toContain("Enter a key of letters");
  expect(keyInput.getAttribute("aria-invalid")).toBe("true");

  fireEvent.change(keyInput, { target: { value: "greeting" } });
  await click(dialog.getByRole("button", { name: "Create key" }));
  expect(dialog.getByRole("alert").textContent).toContain("Another key already uses that name.");

  fireEvent.change(keyInput, { target: { value: "feature_flags" } });
  fireEvent.change(dialog.getByLabelText("Type"), { target: { value: "json" } });
  const value = dialog.getByLabelText("Default value") as HTMLTextAreaElement;
  fireEvent.change(value, { target: { value: "{bad" } });
  expect(value.getAttribute("aria-invalid")).toBe("true");
  await click(dialog.getByRole("button", { name: "Create key" }));
  expect(dialog.getByText(/Invalid JSON:/)).toBeTruthy();
  expect(mock.calls.some((call) => call.method === "POST")).toBe(false);

  fireEvent.change(value, { target: { value: '{"a":1}' } });
  fireEvent.change(dialog.getByLabelText("Description (optional)"), { target: { value: "Remote flag" } });
  await click(dialog.getByRole("button", { name: "Create key" }));
  await screen.findByText(/Key “feature_flags” created/);
  const post = mock.calls.find((call) => call.method === "POST" && call.path === "/api/apps/app_1/config/keys");
  expect(post?.body).toEqual({
    key: "feature_flags",
    type: "json",
    defaultValue: { a: 1 },
    description: "Remote flag",
  });
  expect(await screen.findByRole("group", { name: /^feature_flags\b/ })).toBeTruthy();
  expect(within(keyField("feature_flags")).getByText("Default (not published)")).toBeTruthy();

  await click(screen.getByRole("button", { name: "Edit greeting" }));
  const editDialog = within(screen.getByRole("dialog", { name: "Edit key" }));
  expect((editDialog.getByLabelText("Key") as HTMLInputElement).disabled).toBe(true);
  fireEvent.change(editDialog.getByLabelText("Description (optional)"), { target: { value: "Updated heading" } });
  await click(editDialog.getByRole("button", { name: "Save key" }));
  await screen.findByText(/Key “greeting” saved/);
  const patch = mock.calls.find((call) => call.method === "PATCH" && call.path === "/api/apps/app_1/config/keys/greeting");
  expect(patch?.body).toEqual({ defaultValue: "Hello", description: "Updated heading", expectedRevision: 1 });

  await click(screen.getByRole("button", { name: "Archive max_items" }));
  await screen.findByText(/Key “max_items” archived/);
  await waitFor(() => expect(screen.queryByRole("group", { name: /^max_items\b/ })).toBeNull());
  expect(
    mock.calls.some(
      (call) =>
        call.method === "PATCH" &&
        call.path === "/api/apps/app_1/config/keys/max_items" &&
        call.body.archived === true &&
        call.body.expectedRevision === 1,
    ),
  ).toBe(true);

  await click(await screen.findByRole("button", { name: "Restore max_items" }));
  await screen.findByRole("group", { name: /^max_items\b/ });
});

it("shows a new environment key once, never stores or logs its secret, and revokes it after confirmation", async () => {
  const logs = [vi.spyOn(console, "log").mockImplementation(() => {}), vi.spyOn(console, "info").mockImplementation(() => {})];
  const mock = await open();
  // The app saves its own period preference on mount; clear it so the assertion only sees writes from this flow.
  localStorage.clear();
  const keysSection = screen.getByRole("heading", { name: "Environment keys" }).closest("section")!;
  expect(await within(keysSection).findByText("iOS dev")).toBeTruthy();

  await click(within(keysSection).getByRole("button", { name: "New environment key" }));
  const createDialog = within(screen.getByRole("dialog", { name: "New environment key" }));
  fireEvent.change(createDialog.getByLabelText("Name"), { target: { value: "QA" } });
  await click(createDialog.getByRole("button", { name: "Create key" }));
  const secret = "pck_test_1";
  await createDialog.findByText(secret);
  expect(createDialog.getByText(/only time it is shown/)).toBeTruthy();
  expect(mock.calls.find((call) => call.method === "POST")?.body).toEqual({ name: "QA" });
  expect(localStorage.length).toBe(0);
  expect(sessionStorage.length).toBe(0);
  expect(window.location.hash).not.toContain(secret);
  for (const spy of logs) expect(JSON.stringify(spy.mock.calls)).not.toContain(secret);

  await click(createDialog.getByRole("button", { name: "Done" }));
  expect(screen.queryByText(secret)).toBeNull();
  expect(await within(keysSection).findByText("QA")).toBeTruthy();

  await click(within(keysSection).getByRole("button", { name: "Revoke iOS dev" }));
  const revokeDialog = within(screen.getByRole("dialog", { name: "Revoke “iOS dev”?" }));
  expect(revokeDialog.getByText(/can no longer read development/)).toBeTruthy();
  await click(revokeDialog.getByRole("button", { name: "Revoke" }));
  await screen.findByText(/Key “iOS dev” revoked/);
  expect(
    mock.calls.some((call) => call.method === "DELETE" && call.path === "/api/apps/app_1/config/envs/development/keys/ck_1"),
  ).toBe(true);
  await waitFor(() => expect(within(keysSection).queryByText("iOS dev")).toBeNull());
});

it("gives viewers a read-only view: disabled fields, no write controls, and diffs still work", async () => {
  const mock = await open(viewer);
  expect(screen.getByText(/only editors can change or publish/)).toBeTruthy();
  for (const name of ["New config key", "New environment key", "Publish changes", "Discard changes"])
    expect(screen.queryByRole("button", { name })).toBeNull();
  expect(screen.queryByLabelText("Publish message (optional)")).toBeNull();
  expect(screen.queryByRole("button", { name: /Edit |Archive |Restore |Revoke |Roll back to version/ })).toBeNull();
  expect((within(keyField("greeting")).getByLabelText("Value") as HTMLInputElement).disabled).toBe(true);
  expect((within(keyField("greeting")).getByRole("checkbox", { name: /Enabled/ }) as HTMLInputElement).disabled).toBe(true);

  const history = (await screen.findByRole("heading", { name: "History" })).closest("section")!;
  await click(within(history).getByRole("button", { name: "Compare version 3 with active" }));
  await within(history).findByText('"Hey"');
  expect(mock.calls.every((call) => call.method === "GET")).toBe(true);
});

it("recovers from active, history, publish and rollback errors with accessible alerts", async () => {
  const mock = createMock();
  let activeFails = true;
  let historyFails = true;
  mock.state.override = (call) => {
    if (call.path.endsWith("/envs/development/active") && activeFails)
      return Response.json({ error: "Database is busy" }, { status: 503 });
    if (call.path.endsWith("/envs/development/versions") && call.method === "GET" && historyFails)
      return Response.json({ error: "History unavailable" }, { status: 503 });
    return undefined;
  };
  vi.stubGlobal("fetch", mock.fetch);
  render(
    <AccessProvider principal={editor}>
      <AppView appId="app_1" tab="config" sub={[]} />
    </AccessProvider>,
  );
  const alert = await screen.findByRole("alert");
  expect(alert.textContent).toContain("Database is busy");
  activeFails = false;
  await click(within(alert).getByRole("button", { name: "Retry" }));
  await screen.findByRole("heading", { name: "Values" });

  const history = screen.getByRole("heading", { name: "History" }).closest("section")!;
  const historyAlert = await within(history).findByRole("alert");
  expect(historyAlert.textContent).toContain("History unavailable");
  historyFails = false;
  await click(within(historyAlert).getByRole("button", { name: "Retry" }));
  await within(history).findByText("Release 3");

  let publishFails = true;
  mock.state.override = (call) => {
    if (call.method === "POST" && call.path.endsWith("/versions") && publishFails)
      return Response.json({ error: "Database is busy" }, { status: 503 });
    return undefined;
  };
  fireEvent.change(within(keyField("greeting")).getByLabelText("Value"), { target: { value: "Oops" } });
  await click(screen.getByRole("button", { name: "Publish changes" }));
  expect((await screen.findByRole("alert")).textContent).toContain("Database is busy");
  expect((within(keyField("greeting")).getByLabelText("Value") as HTMLInputElement).value).toBe("Oops");
  publishFails = false;
  await click(screen.getByRole("button", { name: "Publish changes" }));
  await screen.findByText(/Published version 5 to Development/);

  const refreshedHistory = screen.getByRole("heading", { name: "History" }).closest("section")!;
  await click(within(refreshedHistory).getByRole("button", { name: "Roll back to version 3" }));
  const dialog = within(screen.getByRole("dialog", { name: "Roll back Development to version 3?" }));
  await waitFor(() => expect((dialog.getByRole("button", { name: "Roll back" }) as HTMLButtonElement).disabled).toBe(false));
  let rollbackFails = true;
  mock.state.override = (call) => {
    if (call.method === "POST" && call.path.endsWith("/rollback") && rollbackFails)
      return Response.json({ error: "Rollback busy" }, { status: 503 });
    return undefined;
  };
  await click(dialog.getByRole("button", { name: "Roll back" }));
  expect((await dialog.findByRole("alert")).textContent).toContain("Rollback busy");
  expect(screen.getByRole("dialog")).toBeTruthy();
  rollbackFails = false;
  await click(dialog.getByRole("button", { name: "Roll back" }));
  await screen.findByText(/Rolled back Development to version 3/);
  expect(screen.queryByRole("dialog")).toBeNull();
});
