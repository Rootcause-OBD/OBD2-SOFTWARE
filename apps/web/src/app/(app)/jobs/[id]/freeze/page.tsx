"use client";

import { useState } from "react";
import { NeedVehicle, useVehicleLink } from "@/components/job/NeedVehicle";
import { Banner, Button, Card, EmptyState, Mono, Spinner } from "@/components/ui";
import { useEdge } from "@/context/edge";
import { formatReading } from "@/lib/format";
import { readFreezeFrame, type FreezeFrame, type ObdOutcome } from "@/lib/obd-reads";

export default function FreezePage() {
  const { connected } = useVehicleLink();
  const { diag, link } = useEdge();
  const [busy, setBusy] = useState(false);
  const [result, setResult] = useState<ObdOutcome<FreezeFrame> | null>(null);

  const run = async () => {
    setBusy(true);
    try {
      setResult(await readFreezeFrame(diag, link?.protocol));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-4">
      <NeedVehicle what="Freeze frame" />
      <Card
        title="Freeze frame"
        subtitle="Sensor values the engine computer saved when a code was set (mode 02)."
        actions={
          <Button size="sm" variant="blue" busy={busy} disabled={!connected} onClick={() => void run()}>
            Read freeze frame
          </Button>
        }
      >
        {busy ? <Spinner label="Reading freeze frame…" /> : null}
        {!result && !busy ? (
          <EmptyState title="Not read yet">A stored code usually keeps one freeze frame on the engine ECU.</EmptyState>
        ) : null}
        {result?.status === "failed" ? <Banner tone="danger">{result.reason}</Banner> : null}
        {result?.status === "not_supported" ? (
          <Banner tone="info">No freeze frame on this ECU. That is not a pass.</Banner>
        ) : null}
        {result?.status === "ok" ? (
          <div className="space-y-3">
            <p className="text-sm">
              Stored with <Mono>{result.value.code ?? "unknown code"}</Mono>
            </p>
            {result.value.values.length ? (
              <ul className="divide-y divide-line">
                {result.value.values.map((v) => (
                  <li key={v.pid} className="flex min-h-[44px] items-center justify-between gap-3 py-2 text-sm">
                    <span>{v.name}</span>
                    <span className="tabular font-semibold">
                      {formatReading(v.value)} {v.unit}
                    </span>
                  </li>
                ))}
              </ul>
            ) : (
              <p className="text-sm text-muted">The frame named a code but no live PIDs decoded.</p>
            )}
          </div>
        ) : null}
      </Card>
    </div>
  );
}
