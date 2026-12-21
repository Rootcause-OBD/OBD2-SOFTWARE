"use client";

import Link from "next/link";
import { AlertsCard } from "@/components/job/AlertsCard";
import { DetailsCard } from "@/components/job/DetailsCard";
import { DiagnosisSummary } from "@/components/job/DiagnosisSummary";
import { Badge, ButtonLink, Card, EmptyState } from "@/components/ui";
import { useJob } from "@/context/job";

const TOOLS: { href: string; title: string; body: string }[] = [
  { href: "scan", title: "Scan", body: "Stored, pending and permanent codes." },
  { href: "readiness", title: "Readiness", body: "Emissions monitors since last clear." },
  { href: "freeze", title: "Freeze frame", body: "Sensors saved when a code set." },
  { href: "vehicle", title: "Vehicle info", body: "VIN, calibration ID and CVN." },
  { href: "live", title: "Live data", body: "Graphs and recording." },
  { href: "modules", title: "Modules", body: "Every ECU that answered." },
  { href: "service", title: "Service", body: "Actuators and resets (Active mode)." },
  { href: "wiring", title: "Wiring", body: "Shared circuits and schematics." },
  { href: "copilot", title: "Copilot", body: "Ranked causes from the codes." },
  { href: "can", title: "CAN Studio", body: "Raw frames and DBC." },
  { href: "history", title: "History", body: "Playback of recorded live data." },
  { href: "closeout", title: "Close out", body: "Repair notes and customer report." },
];

export default function JobOverviewPage() {
  const { job } = useJob();
  const codes = job?.dtcs ?? [];
  const base = job ? `/jobs/${job.id}` : "/jobs";
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-[1.6fr_1fr]">
      <div className="space-y-4">
        <Card title="Diagnostic tools" subtitle="Every scan-tool page for this job.">
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
            {TOOLS.map((t) => (
              <li key={t.href}>
                <Link
                  href={`${base}/${t.href}`}
                  className="flex min-h-[72px] flex-col justify-center rounded-lg border border-line bg-raised px-3 py-2 hover:border-muted"
                >
                  <span className="text-sm font-semibold">{t.title}</span>
                  <span className="text-xs text-muted">{t.body}</span>
                </Link>
              </li>
            ))}
          </ul>
        </Card>
        <Card
          title="Codes on this job"
          subtitle="Full scan, readiness and freeze frame have their own pages."
          actions={
            <ButtonLink href={job ? `/jobs/${job.id}/scan` : "/jobs"} size="sm" variant="blue">
              Open scan
            </ButtonLink>
          }
        >
          {codes.length ? (
            <ul className="flex flex-wrap gap-2">
              {codes.map((d) => (
                <li key={`${d.module}-${d.code}`}>
                  <Badge tone={d.status === "ACTIVE" || d.status === "confirmed" ? "danger" : "warn"}>
                    {d.code}
                    {d.module ? ` · ${d.module}` : ""}
                  </Badge>
                </li>
              ))}
            </ul>
          ) : (
            <EmptyState
              title="No codes saved"
              action={
                job ? (
                  <Link href={`/jobs/${job.id}/scan`} className="inline-flex min-h-[44px] items-center text-sm font-semibold underline">
                    Scan modules
                  </Link>
                ) : null
              }
            >
              An empty list is not a pass. Scan while the key is on RUN.
            </EmptyState>
          )}
        </Card>
        <AlertsCard />
      </div>
      <div className="space-y-4">
        <DiagnosisSummary />
        <DetailsCard />
      </div>
    </div>
  );
}
