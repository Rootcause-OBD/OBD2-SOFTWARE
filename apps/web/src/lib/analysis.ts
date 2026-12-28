import type { AnalysisInfo, Diagnosis } from "@/lib/api";

export const PREVIOUS_DIAGNOSIS_NOTE =
  "The saved diagnosis is from different fault codes or vehicle details. Review it as a previous result.";

/** P0000 means no fault code; preserve numeric manufacturer codes such as 42. */
export function diagnosticCodes(codes: string[]): string[] {
  return [...new Set(codes.map((code) => code.trim().toUpperCase()).filter((code) => code && code !== "P0000"))];
}

/** Older saved runs may contain a fabricated P0000 cause; it is never fault evidence. */
export function diagnosisCauses(diagnosis: Diagnosis | null) {
  const supplied = new Set(diagnosticCodes(diagnosis?.dtcs ?? []));
  return diagnosis?.result.ranked_causes.filter((cause) => supplied.has(cause.dtc.trim().toUpperCase())) ?? [];
}

/**
 * Causes worth telling a customer. With no platform note and no resolved case,
 * the built-in rules only list generic checks for the technician (LOW, nothing
 * cited): that isn't a finding, and older saved runs worded it like one.
 */
export function reportableCauses(diagnosis: Diagnosis | null) {
  if (diagnosis && engineView(diagnosis.result).label === "AI model") return diagnosisCauses(diagnosis);
  return diagnosisCauses(diagnosis).filter((cause) => cause.confidence_band !== "LOW" || cause.cited_case_ids?.length);
}

export function diagnosisIsStale(diagnosis: Diagnosis | null, codes: string[], profile: string | null): boolean {
  if (!diagnosis) return false;
  return diagnosis.vehicle_profile !== (profile ?? "generic_obd2_uds") ||
    diagnosticCodes(diagnosis.dtcs).sort().join(",") !== diagnosticCodes(codes).sort().join(",");
}

export interface EngineView {
  /** Badge text: "AI model" or "Built-in rules". */
  label: string;
  tone: "accent" | "neutral";
  /** Longer line, e.g. "Amazon Bedrock · model · counted 4 of 50". */
  detail: string;
  /** Plain-English reason the rules ran instead of the model, if any. */
  fallback: string | null;
}

/** How to label who produced a diagnosis or answer, and whether it used quota. */
export function engineView(r: AnalysisInfo & { mode?: string }): EngineView {
  const llm = r.analysis === "llm" || r.mode === "LLM" || r.mode === "KG_RAG_SYNTHESIS";
  if (llm) {
    const counted =
      r.quota_charged && typeof r.quota_used === "number" && typeof r.quota_limit === "number"
        ? `counted ${r.quota_used} of ${r.quota_limit} this month`
        : r.quota_charged
          ? "counted against this month's quota"
          : "";
    return {
      label: "AI model",
      tone: "accent",
      detail: [r.analysis_label ?? "AI model", counted].filter(Boolean).join(" · "),
      fallback: null,
    };
  }
  return {
    label: "Built-in rules",
    tone: "neutral",
    detail: "Built-in rules · free, doesn't use AI quota",
    fallback: r.fallback_text ?? null,
  };
}

/** What pressing Diagnose / Ask will do, before it runs. */
export function nextRunNote(opts: { modelConfigured: boolean; used: number; limit: number }): string {
  if (!opts.modelConfigured) return "Runs the built-in rules. Free: doesn't use AI quota.";
  if (opts.limit > 0 && opts.used >= opts.limit)
    return "This month's AI diagnoses are used up, so the built-in rules will run. They're free.";
  if (opts.limit === 0) return "Your plan has no AI diagnoses, so the built-in rules will run. They're free.";
  return "Uses one AI diagnosis if the model answers. If it can't, the free built-in rules run and nothing is counted.";
}
