import { describe, expect, it } from "vitest";
import { diagnosticCodes, diagnosisCauses, diagnosisIsStale, reportableCauses } from "../src/lib/analysis";
import type { Diagnosis } from "../src/lib/api";

const saved = { dtcs: ["P0171", "P0301"], vehicle_profile: "bmw_e90_n46" } as Diagnosis;

describe("diagnosis evidence", () => {
  it("does not turn no-code markers into faults and keeps manufacturer codes", () => {
    expect(diagnosticCodes(["", " ", "p0000", " P0171 ", "P0171", "42"])).toEqual(["P0171", "42"]);
  });

  it("recognizes the same evidence regardless of order, case or repeated module codes", () => {
    expect(diagnosisIsStale(saved, ["p0301", "P0171", " P0171 ", "P0000"], "bmw_e90_n46")).toBe(false);
  });

  it("marks a saved diagnosis as historical after all codes disappear", () => {
    expect(diagnosisIsStale(saved, [], "bmw_e90_n46")).toBe(true);
    expect(diagnosisIsStale(saved, ["P0000"], "bmw_e90_n46")).toBe(true);
  });

  it("detects changed codes and a changed vehicle profile", () => {
    expect(diagnosisIsStale(saved, ["P0171"], "bmw_e90_n46")).toBe(true);
    expect(diagnosisIsStale(saved, saved.dtcs, "generic_obd2_uds")).toBe(true);
    expect(diagnosisIsStale(null, saved.dtcs, null)).toBe(false);
  });

  it("never displays legacy fabricated P0000 causes or causes absent from the saved scan", () => {
    const result = { ranked_causes: [{ dtc: "P0000" }, { dtc: "P0171" }, { dtc: "P0420" }] } as Diagnosis["result"];
    expect(diagnosisCauses({ ...saved, result }).map((cause) => cause.dtc)).toEqual(["P0171"]);
    expect(diagnosisCauses({ ...saved, dtcs: [], result })).toEqual([]);
    expect(diagnosisCauses(null)).toEqual([]);
  });

  it("keeps generic rule checks off the customer report", () => {
    const cause = (confidence_band: string, cited_case_ids: string[]) => ({ dtc: "P0171", confidence_band, cited_case_ids });
    const ranked_causes = [cause("LOW", []), cause("LOW", ["case-1"]), cause("MEDIUM", [])];
    const run = (analysis: string) => ({ ...saved, result: { analysis, ranked_causes } }) as unknown as Diagnosis;
    expect(reportableCauses(run("rules"))).toEqual(ranked_causes.slice(1));
    expect(reportableCauses(run("llm"))).toEqual(ranked_causes);
    expect(reportableCauses(null)).toEqual([]);
  });
});
