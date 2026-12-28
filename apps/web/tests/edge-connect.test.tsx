// @vitest-environment jsdom
import { act, cleanup, renderHook, waitFor } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { EdgeProvider, useEdge } from "@/context/edge";
import { EdgeRequestError, INITIAL_SNAPSHOT, type EdgeSnapshot } from "@/lib/edge-client";

const mocks = vi.hoisted(() => ({ request: vi.fn() }));

vi.mock("@/context/auth", () => ({ useAuth: () => ({ token: null, status: "anonymous", me: null }) }));
vi.mock("@/lib/edge-client", async (original) => ({
  ...(await original<typeof import("@/lib/edge-client")>()),
  EdgeClient: class {
    constructor(private readonly opts: { onSnapshot: (s: EdgeSnapshot) => void }) {}
    start() {
      this.opts.onSnapshot({ ...INITIAL_SNAPSHOT, phase: "ready" });
    }
    stop() {}
    on() {
      return () => undefined;
    }
    request = mocks.request;
  },
}));

const sent = (type: string) => mocks.request.mock.calls.map(([m]) => m).filter((m) => m.type === type);

async function connectFailing(code: "CLIENT_TIMEOUT" | "ADAPTER_ERROR") {
  mocks.request.mockImplementation(async (m: { type: string }) => {
    if (m.type === "ConnectRequest") throw new EdgeRequestError(code, "failed", "");
    if (m.type === "AdapterListRequest") return { adapters: [] };
    throw new EdgeRequestError("ADAPTER_ERROR", "that adapter is not connected", "");
  });
  const { result } = renderHook(() => useEdge(), { wrapper: EdgeProvider });
  await waitFor(() => expect(result.current.ready).toBe(true));
  await act(async () => {
    await expect(result.current.connectAdapter("elm-1")).rejects.toMatchObject({ code });
  });
  expect(result.current.link).toBeNull();
  expect(result.current.linkError?.code).toBe(code);
}

describe("a connect that fails", () => {
  beforeEach(() => {
    mocks.request.mockReset();
  });
  afterEach(cleanup);

  it("releases the adapter after a timeout, in case the daemon still finishes connecting", async () => {
    await connectFailing("CLIENT_TIMEOUT");
    expect(sent("DisconnectRequest")).toEqual([{ type: "DisconnectRequest", adapter_id: "elm-1" }]);
  });

  it("sends no disconnect when the daemon itself refused", async () => {
    await connectFailing("ADAPTER_ERROR");
    expect(sent("DisconnectRequest")).toEqual([]);
  });
});
