import { describe, expect, it } from "vitest";
import { EdgeRequestError } from "@/lib/edge-client";
import { clearConfirmed, mergeDtcs, mergeJobDtcs, nothingAnswered, parseKwpDtcs, scanModule, scanTargets, type DiagFn } from "@/lib/scan";

const ok = (hex: string) => ({ type: "DiagCommandResponse" as const, request_id: "x", positive: true, response_hex: hex, nrc: null });
const nrc = (sid: number, code: number) => ({
  type: "DiagCommandResponse" as const,
  request_id: "x",
  positive: false,
  response_hex: `7F${sid.toString(16).padStart(2, "0")}${code.toString(16).padStart(2, "0")}`,
  nrc: { code, name: "n" },
});

describe("scanTargets", () => {
  it("uses the simulator's own modules for virtual adapters", () => {
    expect(scanTargets("virtual-ford-falcon-ba", null).map((t) => t.module)).toEqual(["PCM", "IC", "ABS"]);
  });
  it("adds plain OBD on the engine for an unknown vehicle", () => {
    expect(scanTargets("elm-1", null)).toEqual([{ module: "ENGINE", tx: 0x7e0, rx: 0x7e8, protocol: null, obd: true }]);
  });
  it("skips the functional 0x7DF address and infers BMW KWP", () => {
    const t = scanTargets("elm-1", [
      { id: "ECM", bus: "OBD", tx: "0x7DF", rx: "0x7E8" },
      { id: "DME", bus: "D-CAN", tx: "0x6F1", rx: "0x612" },
    ]);
    expect(t.map((x) => [x.module, x.protocol, x.obd])).toEqual([
      ["ENGINE", null, true],
      ["DME", "KWP2000", false],
    ]);
  });
});

describe("parseKwpDtcs", () => {
  it("keeps BMW hex codes", () => {
    expect(parseKwpDtcs("5802 2A82 24 29E0 00".replace(/ /g, "")).map((d) => [d.code, d.status])).toEqual([
      ["2A82", "stored"],
      ["29E0", "history"],
    ]);
  });
});

describe("scanModule", () => {
  const engine = { module: "PCM", tx: 0x7e0, rx: 0x7e8, protocol: "UDS" as const, obd: true };
  it("sends OBD modes on 0x7DF, UDS on the module id", async () => {
    const seen: { tx: number; protocol: string; payloadHex: string }[] = [];
    const diag: DiagFn = async (req) => {
      seen.push({ tx: req.tx, protocol: req.protocol, payloadHex: req.payloadHex });
      return ok("4300");
    };
    await scanModule(diag, engine);
    expect(seen.filter((s) => s.protocol === "OBD").every((s) => s.tx === 0x7df)).toBe(true);
    expect(seen.filter((s) => s.protocol === "UDS").every((s) => s.tx === 0x7e0)).toBe(true);
  });
  it("merges OBD and UDS results per code", async () => {
    const diag: DiagFn = async ({ payloadHex }) =>
      ({ "03": ok("43010171"), "07": ok("47010174"), "0A": ok("4A00"), "1902FF": ok("5902FF01710009") })[payloadHex]!;
    const r = await scanModule(diag, engine);
    expect(r.outcome).toBe("codes");
    expect(r.dtcs.map((d) => [d.code, d.status])).toEqual([
      ["P0171", "confirmed"],
      ["P0174", "pending"],
    ]);
    expect(r.dtcs[0].source).toBe("OBD mode 03, UDS 19 02");
  });
  it("reports a silent module as no response, not as clear", async () => {
    const diag: DiagFn = async () => {
      throw new EdgeRequestError("TIMEOUT", "no reply", "");
    };
    expect((await scanModule(diag, engine)).outcome).toBe("no_response");
  });
  it("still reads pending codes if stored-code mode times out", async () => {
    const diag: DiagFn = async ({ payloadHex }) => {
      if (payloadHex === "03") throw new EdgeRequestError("TIMEOUT", "no reply", "");
      if (payloadHex === "07") return ok("47010174");
      throw new EdgeRequestError("TIMEOUT", "no reply", "");
    };
    const r = await scanModule(diag, { module: "ENGINE", tx: 0x7e0, rx: 0x7e8, protocol: null, obd: true });
    expect(r.outcome).toBe("codes");
    expect(r.dtcs.map((d) => d.code)).toEqual(["P0174"]);
  });
  it("reports refusals honestly", async () => {
    const t = { module: "ABS", tx: 0x760, rx: 0x768, protocol: "UDS" as const, obd: false };
    const r = await scanModule(async () => nrc(0x19, 0x22), t);
    expect(r.outcome).toBe("refused");
    expect(r.message).toMatch(/Conditions/);
  });
  it("says clear only when the module answered with no codes", async () => {
    const t = { module: "IC", tx: 0x720, rx: 0x728, protocol: "UDS" as const, obd: false };
    expect((await scanModule(async () => ok("5902FF"), t)).outcome).toBe("clear");
  });
});

describe("mergeDtcs", () => {
  it("keeps the most serious status", () => {
    const m = mergeDtcs([
      { code: "P0171", module: "PCM", source: "A", status: "pending", statusByte: null, ftb: null },
      { code: "P0171", module: "PCM", source: "B", status: "confirmed", statusByte: 9, ftb: 0 },
    ]);
    expect(m).toHaveLength(1);
    expect(m[0].status).toBe("confirmed");
    expect(m[0].source).toBe("A, B");
  });
});

describe("mergeJobDtcs", () => {
  const rec = (code: string, module: string, status = "confirmed") => ({ code, module, status, source: "UDS 19 02", description: "", status_byte: null });
  const res = (module: string, outcome: "codes" | "clear" | "no_response") =>
    ({ target: { module, tx: 0x7e0, rx: 0x7e8, protocol: "UDS", obd: false }, outcome, dtcs: [], message: "" }) as never;
  it("keeps codes that a verification rescan no longer sees, marked cleared", () => {
    const merged = mergeJobDtcs([rec("P0171", "PCM"), rec("C1145", "ABS")], [res("PCM", "clear"), res("ABS", "clear")], []);
    expect(merged.map((d) => [d.code, d.status])).toEqual([["P0171", "cleared"], ["C1145", "cleared"]]);
  });
  it("replaces codes read again and leaves silent modules alone", () => {
    const merged = mergeJobDtcs(
      [rec("P0171", "PCM", "pending"), rec("C1145", "ABS")],
      [res("PCM", "codes"), res("ABS", "no_response")],
      [rec("P0171", "PCM", "confirmed")],
    );
    expect(merged.map((d) => [d.code, d.status])).toEqual([["P0171", "confirmed"], ["C1145", "confirmed"]]);
  });
});

describe("incomplete reads are not a clean bill of health", () => {
  const engine = { module: "ENGINE", tx: 0x7e0, rx: 0x7e8, protocol: null, obd: true };
  it("does not mark a truncated or wrongly framed response as clear", async () => {
    expect((await scanModule(async () => ok("4302"), engine)).outcome).toBe("error");
    expect((await scanModule(async () => ok("4100"), engine)).outcome).toBe("error");
  });
  it("retains an earlier code when another part of the scan fails", async () => {
    const result = await scanModule(async ({ payloadHex }) => {
      if (payloadHex === "03") return ok("43010171");
      throw new EdgeRequestError("TIMEOUT", "no reply", "");
    }, engine);
    expect(result.outcome).toBe("codes");
    expect(result.partial).toBe(true);
    const previous = { module: "ENGINE", code: "P0174", status: "pending", source: "OBD mode 07", description: "", status_byte: null };
    expect(mergeJobDtcs([previous], [result], [])).toEqual([previous]);
  });
  it("does not report no codes after a read succeeded but another timed out", async () => {
    const result = await scanModule(async ({ payloadHex }) => {
      if (payloadHex === "03") return ok("4300");
      throw new EdgeRequestError("TIMEOUT", "no reply", "");
    }, engine);
    expect(result.outcome).toBe("error");
  });
  const bare: DiagFn = async ({ payloadHex }) => ok({ "03": "43", "07": "47" }[payloadHex] ?? "4A");
  it.each([undefined, null, "AUTO", "ISO15765_11_500", "ISO15765_29_500"] as const)(
    "treats a bare service byte as unreadable, not as no codes, on %s",
    async (bus) => {
      expect((await scanModule(bare, engine, bus)).outcome).toBe("error");
    },
  );
  it.each(["ISO9141_2", "ISO14230_5BAUD", "ISO14230_FAST", "J1850_PWM", "J1850_VPW"] as const)(
    "accepts a bare service byte as no codes on %s, which has no count byte",
    async (bus) => {
      const result = await scanModule(bare, engine, bus);
      expect(result.outcome).toBe("clear");
      expect(result.partial).toBeFalsy();
      expect((await scanModule(async () => ok("41"), engine, bus)).outcome).toBe("error");
      expect((await scanModule(async () => ok(""), engine, bus)).outcome).toBe("error");
    },
  );
  it("accepts an older engine that says it has no permanent-code service", async () => {
    const without0A: DiagFn = async ({ payloadHex }) =>
      payloadHex === "0A" ? nrc(0x0a, 0x11) : ok(payloadHex === "03" ? "4300" : "4700");
    expect((await scanModule(without0A, engine)).outcome).toBe("clear");
    const busy0A: DiagFn = async ({ payloadHex }) =>
      payloadHex === "0A" ? nrc(0x0a, 0x22) : ok(payloadHex === "03" ? "4300" : "4700");
    expect((await scanModule(busy0A, engine)).outcome).toBe("error");
  });
  it("tells an incomplete read apart from a silent vehicle", async () => {
    const silent: DiagFn = async () => {
      throw new EdgeRequestError("TIMEOUT", "no reply", "");
    };
    const some: DiagFn = async (r) => (r.payloadHex === "03" ? ok("4300") : silent(r));
    expect(nothingAnswered([await scanModule(silent, engine)])).toBe(true);
    expect(nothingAnswered([await scanModule(some, engine)])).toBe(false);
  });
  it("confirms a clear only from complete reads", async () => {
    const abs = { module: "ABS", tx: 0x760, rx: 0x768, protocol: "UDS" as const, obd: false };
    const silent = await scanModule(async () => {
      throw new EdgeRequestError("TIMEOUT", "no reply", "");
    }, abs);
    const clear = await scanModule(async () => ok("5902FF"), abs);
    const history = await scanModule(async () => ok("5902FF01710000"), abs);
    const current = await scanModule(async () => ok("5902FF01710009"), abs);
    expect(clearConfirmed([clear, history])).toBe(true);
    expect(clearConfirmed([clear, silent])).toBe(false);
    expect(clearConfirmed([clear, current])).toBe(false);
    expect(clearConfirmed([])).toBe(false);
  });
});
