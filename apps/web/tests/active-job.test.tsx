// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import { ActiveJobProvider, useActiveJob } from "@/context/active-job";
import { ACTIVE_JOB_KEY, setCurrentSession } from "@/lib/browser-data";

const auth = vi.hoisted(() => ({ token: "" }));
vi.mock("@/context/auth", async (original) => ({
  ...(await original<typeof import("@/context/auth")>()),
  // `me` is null, as it is while the cloud can't be reached.
  useAuth: () => ({ token: auth.token, me: null }),
}));

const session = (tenant_id: string) => `e30.${btoa(JSON.stringify({ tenant_id }))}.sig`;
const golf = { id: "j1", vehicle_label: "Golf", vin_redacted: null, status: "OPEN" as const };

let setActive: ReturnType<typeof useActiveJob>["setActive"];
function Probe() {
  const value = useActiveJob();
  setActive = value.setActive;
  return <p data-testid="v">{value.active?.vehicle_label ?? "none"}</p>;
}
function show(workshop: string) {
  cleanup();
  auth.token = session(workshop);
  setCurrentSession(auth.token);
  render(<ActiveJobProvider><Probe /></ActiveJobProvider>);
  return () => screen.getByTestId("v").textContent;
}

afterEach(() => {
  cleanup();
  localStorage.clear();
});

it("shows the last vehicle offline, but only in its own workshop", () => {
  show("t1");
  act(() => setActive(golf));
  expect(show("t1")()).toBe("Golf");
  expect(show("t2")()).toBe("none");
});

it("a job that loads after sign-out doesn't put the vehicle back", () => {
  show("t1");
  setCurrentSession(null);
  act(() => setActive(golf));
  expect(localStorage.getItem(ACTIVE_JOB_KEY)).toBeNull();
});

it("still shows the vehicle when the browser refuses to store anything", () => {
  const setItem = vi.spyOn(Storage.prototype, "setItem").mockImplementation(() => {
    throw new DOMException("full", "QuotaExceededError");
  });
  const shown = show("t1");
  act(() => setActive(golf));
  expect(shown()).toBe("Golf");
  setItem.mockRestore();
});
