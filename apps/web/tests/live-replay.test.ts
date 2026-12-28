import { describe, expect, it } from "vitest";
import { gaugeRange } from "@/components/charts/Gauge";
import { toCsv } from "@/components/job/RecordingReplay";

describe("recorded live data CSV", () => {
  it("lists every reading oldest first and quotes names that need it", () => {
    const t0 = Date.UTC(2026, 11, 14, 10, 0, 0);
    const csv = toCsv([
      { pid: 0x0c, name: "Engine RPM", unit: "rpm", points: [{ t: t0 + 1000, v: 900 }, { t: t0, v: 850 }] },
      { pid: 0x05, name: 'Coolant, "ECT"', unit: "°C", points: [{ t: t0, v: 88.5 }] },
    ]);
    expect(csv.trim().split("\n")).toEqual([
      "time,pid,name,value,unit",
      `2026-12-14T10:00:00.000Z,0x05,"Coolant, ""ECT""",88.5,°C`,
      "2026-12-14T10:00:00.000Z,0x0C,Engine RPM,850,rpm",
      "2026-12-14T10:00:01.000Z,0x0C,Engine RPM,900,rpm",
    ]);
  });
});

describe("gauge scale", () => {
  it("uses the dash scale for known PIDs and widens it for readings outside", () => {
    expect(gaugeRange(0x0c, { lo: 700, hi: 3000 })).toEqual([0, 8000]);
    expect(gaugeRange(0x0c, { lo: 700, hi: 9000 })).toEqual([0, 9000]);
  });
  it("fits other PIDs to what they reported", () => {
    expect(gaugeRange(0x99, null)).toEqual([0, 1]);
    const [lo, hi] = gaugeRange(0x99, { lo: 10, hi: 20 });
    expect(lo).toBeLessThan(10);
    expect(hi).toBeGreaterThan(20);
  });
});
