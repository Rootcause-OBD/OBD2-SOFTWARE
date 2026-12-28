"use client";

import { useState } from "react";
import { NeedVehicle, useVehicleLink } from "@/components/job/NeedVehicle";
import { Badge, Banner, Button, Card, EmptyState, Spinner } from "@/components/ui";
import { useEdge } from "@/context/edge";
import { readReadiness, type ObdOutcome } from "@/lib/obd-reads";
import type { Readiness } from "@obd2/core/obd-pids";

const STATE_TONE = { complete: "ok", incomplete: "warn", "not supported": "neutral" } as const;
const STATE_WORD = { complete: "Complete", incomplete: "Incomplete", "not supported": "Not supported" } as const;

export default function ReadinessPage() {
  const { connected } = useVehicleLink();
  const { diag, link } = useEdge();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ObdOutcome<Readiness> | null>(null);

  const run = async () => {
    setBusy(true);
    try {
      setResult(await readReadiness(diag, link?.protocol));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <NeedVehicle what="Readiness monitors" />
      <Card
        title="Emissions readiness"
        subtitle="Which self-tests have completed since codes were last cleared (mode 01 PID 01)."
        actions={
          <Button size="sm" variant="blue" busy={busy} disabled={!connected} onClick={() => void run()}>
            Read monitors
          </Button>
        }
      >
        {busy ? <Spinner label="Reading monitors…" /> : null}
        {!result && !busy ? (
          <EmptyState title="Not read yet">Connect the vehicle on RUN and read the monitors.</EmptyState>
        ) : null}
        {result?.status === "failed" ? <Banner tone="danger">{result.reason}</Banner> : null}
        {result?.status === "not_supported" ? (
          <Banner tone="info">This ECU did not answer readiness. That is not a pass.</Banner>
        ) : null}
        {result?.status === "ok" ? (
          <div className="space-y-3">
            <p className="text-sm">
              Check-engine light: <Badge tone={result.value.milOn ? "danger" : "ok"}>{result.value.milOn ? "On" : "Off"}</Badge>
              <span className="ml-2 text-muted">
                {result.value.storedCodes} stored code{result.value.storedCodes === 1 ? "" : "s"} ·{" "}
                {result.value.ignition === "spark" ? "Petrol" : "Diesel"} monitors
              </span>
            </p>
            <ul className="divide-y divide-line">
              {result.value.monitors.map((m) => (
                <li key={m.name} className="flex min-h-[44px] items-center justify-between gap-3 py-2">
                  <span className="text-sm">{m.name}</span>
                  <Badge tone={STATE_TONE[m.state]}>{STATE_WORD[m.state]}</Badge>
                </li>
              ))}
            </ul>
          </div>
        ) : null}
      </Card>
    </div>
  );
}
