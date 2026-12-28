// @vitest-environment jsdom
import { renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

const edge = vi.hoisted(() => ({
  requestSafetyToken: vi.fn(),
  diag: vi.fn(),
  snapshot: { hello: null },
}));
vi.mock("@/context/edge", () => ({ useEdge: () => edge }));
vi.mock("@/context/auth", () => ({ useAuth: () => ({ token: null }) }));

import { useGatedRunner, type GatedStep } from "@/components/safety/useGated";

const step = (module: string, tx: number): GatedStep => ({
  label: `Clear codes on ${module}`,
  module,
  tx,
  rx: tx + 8,
  protocol: "UDS",
  payloadHex: "14FFFFFF",
});
const STEPS = [step("PCM", 0x7e0), step("TCM", 0x7e1), step("ABS", 0x7e2)];

describe("useGatedRunner stop", () => {
  beforeEach(() => {
    edge.requestSafetyToken.mockReset().mockResolvedValue({ safety_token: "t" });
    edge.diag.mockReset().mockResolvedValue({ positive: true });
  });

  const runner = () => renderHook(() => useGatedRunner(null)).result.current.run;

  it("sends every step when not stopped", async () => {
    expect(await runner()(STEPS, "ack")).toHaveLength(3);
    expect(edge.diag).toHaveBeenCalledTimes(3);
  });

  it("sends nothing more once stopped during a step", async () => {
    let stopped = false;
    edge.diag.mockImplementation(async () => {
      stopped = true;
      return { positive: true };
    });
    const results = await runner()(STEPS, "ack", () => stopped);
    expect(results.map((r) => r.step.module)).toEqual(["PCM"]);
    expect(edge.requestSafetyToken).toHaveBeenCalledTimes(1);
    expect(edge.diag).toHaveBeenCalledTimes(1);
  });

  it("doesn't use a token issued after the stop", async () => {
    let stopped = false;
    edge.requestSafetyToken.mockImplementation(async () => {
      stopped = true;
      return { safety_token: "t" };
    });
    expect(await runner()(STEPS, "ack", () => stopped)).toEqual([]);
    expect(edge.diag).not.toHaveBeenCalled();
  });
});
