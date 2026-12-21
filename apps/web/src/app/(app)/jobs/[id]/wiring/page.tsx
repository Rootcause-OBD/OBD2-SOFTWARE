"use client";

import Link from "next/link";
import { WiringTopologyViewer, type WiringNode } from "@/components/graph/WiringTopologyViewer";
import { SchematicsCard } from "@/components/files/SchematicsCard";
import { ButtonLink, Card, EmptyState } from "@/components/ui";
import { useJob } from "@/context/job";
import { diagnosisCauses } from "@/lib/analysis";

export default function WiringPage() {
  const { job } = useJob();
  if (!job) return null;
  const d = job.diagnosis;
  const causes = diagnosisCauses(d);
  const cited = new Set(causes.flatMap((c) => c.cited_nodes ?? []).map((n) => n.toLowerCase()));
  const ids = [...new Set([...(d?.result.shared_circuit_nodes ?? []), ...causes.flatMap((c) => c.cited_nodes ?? [])])];
  const nodes: WiringNode[] = ids.map((id) => ({ id, cited: cited.has(id.toLowerCase()) }));

  return (
    <div className="grid gap-4 xl:grid-cols-[1.5fr_1fr]">
      <Card
        title="Shared circuits"
        subtitle="Fuses, grounds and modules the diagnosis tied to the codes. This is the graph view until live Neo4j topology is wired in."
        actions={
          <ButtonLink href={`/jobs/${job.id}/copilot`} size="sm">
            Open Copilot
          </ButtonLink>
        }
      >
        {nodes.length ? (
          <WiringTopologyViewer nodes={nodes} failing={[...cited]} />
        ) : (
          <EmptyState
            title="No wiring graph yet"
            action={
              <Link href={`/jobs/${job.id}/copilot`} className="inline-flex min-h-[44px] items-center text-sm font-semibold underline">
                Diagnose
              </Link>
            }
          >
            Scan codes, then run Copilot. Shared nodes from that run show here.
          </EmptyState>
        )}
      </Card>
      <SchematicsCard vehicleProfile={job.vehicle_profile} />
    </div>
  );
}
