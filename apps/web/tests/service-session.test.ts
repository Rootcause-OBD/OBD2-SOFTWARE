import { describe, expect, it, vi } from "vitest";
import { confirmSessionExit } from "../src/lib/service-session";

describe("service session exit acknowledgement", () => {
  it("records a confirmed session only after a positive module response", async () => {
    const send = vi.fn().mockResolvedValue({ positive: true });
    expect(await confirmSessionExit(send)).toEqual({
      ok: true, outcome: "response", message: "The module confirmed its default session.",
    });
    expect(send).toHaveBeenCalledTimes(1);
  });

  it("keeps the ECU refusal and NRC instead of reporting a successful stop", async () => {
    const result = await confirmSessionExit(async () => ({ positive: false, nrc: { code: 0x22, name: "conditionsNotCorrect" } }));
    expect(result).toMatchObject({ ok: false, outcome: "refused", nrc: 0x22 });
    expect(result.message).toContain("refused");
    expect(result.message).toContain("Verify the module's state");
  });

  it.each([new Error("TIMEOUT"), new Error("Connection lost")])("records an unconfirmed result after a transport failure: %s", async (error) => {
    const result = await confirmSessionExit(async () => { throw error; });
    expect(result).toMatchObject({ ok: false, outcome: "logged" });
    expect(result.message).toContain("not confirmed");
    expect(result.message).toContain(error.message);
  });
});
