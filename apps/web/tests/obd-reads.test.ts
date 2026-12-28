import { describe, expect, it } from "vitest";
import { readCalid, readEngineVin, readFreezeFrame, readReadiness } from "@/lib/obd-reads";
import type { DiagFn } from "@/lib/scan";

function diag(map: Record<string, { hex: string; positive?: boolean; nrc?: number }>): DiagFn {
  return async (req) => {
    const hit = map[req.payloadHex.toUpperCase()];
    if (!hit) return { type: "DiagCommandResponse", request_id: "r", positive: false, response_hex: "", nrc: { code: 0x11, name: "serviceNotSupported" } };
    return {
      type: "DiagCommandResponse",
      request_id: "r",
      positive: hit.positive !== false,
      response_hex: hit.hex,
      nrc: hit.nrc != null ? { code: hit.nrc, name: "nrc" } : null,
    };
  };
}

describe("obd-reads", () => {
  it("decodes readiness from 0101", async () => {
    const r = await readReadiness(diag({ "0101": { hex: "410100078000" } }));
    expect(r.status).toBe("ok");
    if (r.status === "ok") {
      expect(r.value.milOn).toBe(false);
      expect(r.value.storedCodes).toBe(0);
    }
  });

  it("asks the engine on its own id, 11-bit and 29-bit", async () => {
    const seen: number[] = [];
    const spy: DiagFn = async (req) => {
      seen.push(req.tx);
      return diag({})(req);
    };
    await readEngineVin(spy, "ISO15765_11_500");
    await readEngineVin(spy, "ISO15765_29_500");
    expect(seen).toEqual([0x7e0, 0x18da10f1]);
  });

  it("parses a VIN from 0902", async () => {
    const ascii = [..."1HGCM82633A004352"].map((c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("");
    const r = await readEngineVin(diag({ "0902": { hex: `490201${ascii}` } }));
    expect(r.status).toBe("ok");
    if (r.status === "ok") expect(r.value).toBe("1HGCM82633A004352");
  });

  it("joins J1850 Mode 09 record frames into a VIN", async () => {
    const vin = "1HGCM82633A004352";
    const framed = [vin.slice(0, 4), vin.slice(4, 8), vin.slice(8, 12), vin.slice(12, 16), vin.slice(16)]
      .map((part, i) => `4902${(i + 1).toString(16).padStart(2, "0")}${[...part].map((c) => c.charCodeAt(0).toString(16).padStart(2, "0")).join("")}`)
      .join("");
    const r = await readEngineVin(diag({ "0902": { hex: framed } }));
    expect(r.status).toBe("ok");
    if (r.status === "ok") expect(r.value).toBe(vin);
  });

  it("asks for the plate when 0902 is not a VIN", async () => {
    const r = await readEngineVin(diag({ "0902": { hex: "490201414243" } }));
    expect(r.status).toBe("failed");
    if (r.status === "failed") expect(r.reason).toMatch(/plate/);
  });

  it("treats empty freeze DTC as not supported", async () => {
    const r = await readFreezeFrame(diag({ "020200": { hex: "4202000000" } }));
    expect(r.status).toBe("not_supported");
  });

  it("reads CALID ASCII", async () => {
    const r = await readCalid(diag({ "0904": { hex: "490401" + Buffer.from("N46B20O0").toString("hex") } }));
    expect(r.status).toBe("ok");
    if (r.status === "ok") expect(r.value).toContain("N46");
  });
});
