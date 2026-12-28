// @vitest-environment jsdom
import { act, cleanup, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { AuthProvider, SESSION_KEY, useAuth } from "@/context/auth";
import { ACTIVE_JOB_KEY, copilotThreadKey } from "@/lib/browser-data";
import { safeReturnTo } from "@/lib/sso";

const token = `e30.${btoa(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 36_000 }))}.sig`;

function Probe() {
  const { status, me, signOut } = useAuth();
  return (
    <button onClick={signOut}>
      {status}:{me?.user.email ?? "nobody"}
    </button>
  );
}

beforeEach(() => {
  vi.useFakeTimers();
  localStorage.setItem(SESSION_KEY, token);
});
afterEach(() => {
  cleanup();
  vi.useRealTimers();
  vi.unstubAllGlobals();
  localStorage.clear();
  sessionStorage.clear();
});

const meReply = () => new Response(JSON.stringify({ user: { email: "sam@example.com" }, workspace: { tenant_id: "t1" } }));

it("a retry queued while offline doesn't bring the account back after sign-out", async () => {
  const fetchMock = vi.fn().mockRejectedValueOnce(new TypeError("offline")).mockImplementation(async () => meReply());
  vi.stubGlobal("fetch", fetchMock);
  render(<AuthProvider><Probe /></AuthProvider>);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  expect(screen.getByRole("button").textContent).toBe("signed_in:nobody");
  act(() => screen.getByRole("button").click());
  await act(async () => { await vi.advanceTimersByTimeAsync(20_000); });
  expect(screen.getByRole("button").textContent).toBe("signed_out:nobody");
  // The only other request is sign-out telling the server to end the session.
  const paths = fetchMock.mock.calls.map(([url]) => String(url).replace(/^.*(?=\/api\/)/, ""));
  expect(paths).toEqual(["/api/v1/auth/me", "/api/v1/auth/logout"]);
});

it("a reply still on its way at sign-out is ignored", async () => {
  let answer: (r: Response) => void = () => {};
  vi.stubGlobal("fetch", vi.fn(() => new Promise<Response>((resolve) => { answer = resolve; })));
  render(<AuthProvider><Probe /></AuthProvider>);
  act(() => screen.getByRole("button").click());
  await act(async () => { answer(meReply()); await vi.advanceTimersByTimeAsync(0); });
  expect(screen.getByRole("button").textContent).toBe("signed_out:nobody");
});

it("sign-out removes the last vehicle and Copilot questions, not settings", async () => {
  vi.stubGlobal("fetch", vi.fn(async () => meReply()));
  localStorage.setItem(ACTIVE_JOB_KEY, "{}");
  localStorage.setItem("rootcause.theme", "daylight");
  sessionStorage.setItem(copilotThreadKey("j1"), "[]");
  sessionStorage.setItem(copilotThreadKey("j2"), "[]");
  render(<AuthProvider><Probe /></AuthProvider>);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  act(() => screen.getByRole("button").click());
  expect(Object.keys(sessionStorage)).toEqual([]);
  expect(Object.keys(localStorage)).toEqual(["rootcause.theme"]);
});

it("return paths stay on this site", () => {
  expect(safeReturnTo("/jobs/1?tab=2")).toBe("/jobs/1?tab=2");
  expect(safeReturnTo("/", "/home?welcome=1")).toBe("/home?welcome=1");
  for (const bad of [null, "", "jobs", "//evil", "https://evil", "/\\evil", "/\t/evil", "/\n/evil"]) {
    expect(safeReturnTo(bad)).toBe("/home");
  }
});

it("a tab that signed in itself follows a sign-out in another tab", async () => {
  localStorage.clear();
  vi.stubGlobal("fetch", vi.fn(async (url: string) =>
    String(url).endsWith("/login") ? new Response(JSON.stringify({ access_token: token })) : meReply()));
  let signIn: ReturnType<typeof useAuth>["signIn"];
  function Grab() {
    signIn = useAuth().signIn;
    return null;
  }
  render(<AuthProvider><Probe /><Grab /></AuthProvider>);
  await act(async () => { await signIn("sam@example.com", "x"); });
  expect(screen.getByRole("button").textContent).toBe("signed_in:sam@example.com");
  localStorage.removeItem(SESSION_KEY);
  act(() => { window.dispatchEvent(new StorageEvent("storage", { key: SESSION_KEY })); });
  expect(screen.getByRole("button").textContent).toBe("signed_out:nobody");
});

it("work still finishing at sign-out can't sign the account back in", async () => {
  let grant: (r: Response) => void = () => {};
  vi.stubGlobal("fetch", vi.fn((url: string) =>
    String(url).endsWith("/switch-workspace")
      ? new Promise<Response>((resolve) => { grant = resolve; })
      : Promise.resolve(meReply())));
  let auth!: ReturnType<typeof useAuth>;
  function Grab() {
    auth = useAuth();
    return null;
  }
  render(<AuthProvider><Probe /><Grab /></AuthProvider>);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  const { refresh, switchWorkspace } = auth; // as held by a page that asked before sign-out
  const switching = switchWorkspace("t2");
  act(() => auth.signOut());
  await act(async () => {
    grant(new Response(JSON.stringify({ access_token: token })));
    await switching;
    await refresh();
  });
  expect(screen.getByRole("button").textContent).toBe("signed_out:nobody");
  expect(localStorage.getItem(SESSION_KEY)).toBeNull();
});

it.each([["in order", [0, 1]], ["out of order", [1, 0]]])(
  "the last workshop picked wins when answers arrive %s",
  async (_name, order) => {
    const answers: ((r: Response) => void)[] = [];
    vi.stubGlobal("fetch", vi.fn((url: string) =>
      String(url).endsWith("/switch-workspace")
        ? new Promise<Response>((resolve) => { answers.push(resolve); })
        : Promise.resolve(meReply())));
    let auth!: ReturnType<typeof useAuth>;
    function Grab() {
      auth = useAuth();
      return null;
    }
    render(<AuthProvider><Grab /></AuthProvider>);
    await act(async () => { await vi.advanceTimersByTimeAsync(0); });
    const { switchWorkspace } = auth;
    const switches = [switchWorkspace("t2"), switchWorkspace("t3")];
    for (const i of order) {
      await act(async () => {
        answers[i](new Response(JSON.stringify({ access_token: `${token}${i}` })));
        await switches[i];
      });
    }
    expect(localStorage.getItem(SESSION_KEY)).toBe(`${token}1`);
  },
);

it.each(["another tab", "a new sign-in"])("a late workshop grant can't replace the session from %s", async (from) => {
  let grant: (r: Response) => void = () => {};
  vi.stubGlobal("fetch", vi.fn((url: string) => {
    if (String(url).endsWith("/switch-workspace")) return new Promise<Response>((resolve) => { grant = resolve; });
    if (String(url).endsWith("/login")) return Promise.resolve(new Response(JSON.stringify({ access_token: `${token}new` })));
    return Promise.resolve(meReply());
  }));
  let auth!: ReturnType<typeof useAuth>;
  function Grab() {
    auth = useAuth();
    return null;
  }
  render(<AuthProvider><Grab /></AuthProvider>);
  await act(async () => { await vi.advanceTimersByTimeAsync(0); });
  const switching = auth.switchWorkspace("t2");
  await act(async () => {
    if (from === "another tab") {
      localStorage.setItem(SESSION_KEY, `${token}new`);
      window.dispatchEvent(new StorageEvent("storage", { key: SESSION_KEY }));
    } else await auth.signIn("pat@example.com", "x");
  });
  await act(async () => {
    grant(new Response(JSON.stringify({ access_token: `${token}old` })));
    await switching;
  });
  expect(localStorage.getItem(SESSION_KEY)).toBe(`${token}new`);
  expect(auth.token).toBe(`${token}new`);
});
