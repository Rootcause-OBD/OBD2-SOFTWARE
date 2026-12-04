"use client";

import { Badge, Banner, ButtonLink, Card, EmptyState, type Tone } from "@/components/ui";
import { useJob } from "@/context/job";
import { diagnosticCodes, diagnosisCauses, diagnosisIsStale, engineView, PREVIOUS_DIAGNOSIS_NOTE } from "@/lib/analysis";
import { formatDateTime } from "@/lib/format";

export const BAND_TONE: Record<string, Tone> = { HIGH: "ok", MEDIUM: "warn", LOW: "neutral" };

export function DiagnosisSummary() {
  const { job } = useJob();
  if (!job) return null;
  const d = job.diagnosis;
  const causes = diagnosisCauses(d);
  const top = causes[0];
  const stale = diagnosisIsStale(d, job.dtcs.map((dtc) => dtc.code), job.vehicle_profile);
  return (
    <Card
      title="Root cause"
      subtitle={d ? `From ${d.dtcs.join(", ") || "no codes"} · ${formatDateTime(d.at)}` : "Ranked causes grounded in wiring data and resolved cases."}
      actions={<ButtonLink href={`/jobs/${job.id}/copilot`} size="sm">{d ? "Open Copilot" : "Diagnose"}</ButtonLink>}
    >
      {!d ? (
        <EmptyState title={job.dtcs.length ? "Not diagnosed yet" : "Scan for codes first"}>
          {job.dtcs.length ? "Run the AI diagnosis on the codes saved to this job." : "The diagnosis works from the codes read off this vehicle."}
        </EmptyState>
      ) : top ? (
        <div className="space-y-2 text-sm">
          {stale ? <Banner tone="info">{PREVIOUS_DIAGNOSIS_NOTE}</Banner> : null}
          <p className="flex flex-wrap items-center gap-2 text-xs text-muted">
            <Badge tone={engineView(d.result).tone}>{engineView(d.result).label}</Badge>
            {engineView(d.result).fallback ?? (d.result.quota_charged ? "Counted against this month's AI quota." : null)}
          </p>
          <p className="flex flex-wrap items-center gap-2">
            <span className="font-mono font-bold">{top.dtc}</span>
            <Badge tone={BAND_TONE[top.confidence_band] ?? "neutral"}>{top.confidence_band} confidence</Badge>
          </p>
          <p>{top.hypothesis}</p>
          {causes.length > 1 ? (
            <p className="text-xs text-muted">+{causes.length - 1} more in Copilot</p>
          ) : null}
        </div>
      ) : (
        <p className="text-sm text-muted">{diagnosticCodes(d.dtcs).length ? "No ranked causes were returned." : "No fault codes were supplied. This does not establish that the vehicle is fault-free."}</p>
      )}
    </Card>
  );
}
