"use client";

import { useState } from "react";
import { NeedVehicle, useVehicleLink } from "@/components/job/NeedVehicle";
import { DetailsCard } from "@/components/job/DetailsCard";
import { Banner, Button, Card, EmptyState, Mono, Spinner } from "@/components/ui";
import { useEdge } from "@/context/edge";
import { useJob } from "@/context/job";
import { readCalid, readCvn, readEngineVin, type ObdOutcome } from "@/lib/obd-reads";
import { redactVin } from "@obd2/core/vin";

function Line({ label, value }: { label: string; value: ObdOutcome<string> | null }) {
  let text = "Not read";
  if (value?.status === "ok") text = value.value;
  else if (value?.status === "not_supported") text = "Not supported";
  else if (value?.status === "failed") text = value.reason;
  return (
    <div className="flex min-h-[44px] flex-wrap items-center justify-between gap-2 border-b border-line py-2 text-sm last:border-0">
      <span className="text-muted">{label}</span>
      {value?.status === "ok" ? <Mono>{text}</Mono> : <span>{text}</span>}
    </div>
  );
}

export default function VehicleInfoPage() {
  const { connected } = useVehicleLink();
  const { job, update } = useJob();
  const { diag, link } = useEdge();
  const [busy, setBusy] = useState(false);
  const [vin, setVin] = useState<ObdOutcome<string> | null>(null);
  const [calid, setCalid] = useState<ObdOutcome<string> | null>(null);
  const [cvn, setCvn] = useState<ObdOutcome<string> | null>(null);
  const [saveNote, setSaveNote] = useState<string | null>(null);

  const run = async () => {
    setBusy(true);
    setSaveNote(null);
    try {
      const v = await readEngineVin(diag, link?.protocol);
      setVin(v);
      setCalid(await readCalid(diag, link?.protocol));
      setCvn(await readCvn(diag, link?.protocol));
      if (v.status === "ok" && job?.status === "OPEN" && job.can_edit !== false) {
        try {
          await update({ vin: v.value });
          setSaveNote(`VIN saved as ${redactVin(v.value)} (serial hidden).`);
        } catch (e) {
          setSaveNote(e instanceof Error ? e.message : "VIN read, not saved on the job.");
        }
      }
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
      <div className="space-y-4">
        <NeedVehicle what="Vehicle info" />
        <Card
          title="From the engine computer"
          subtitle="Mode 09: VIN, calibration ID and CVN. Serial digits are hidden on the job."
          actions={
            <Button size="sm" variant="blue" busy={busy} disabled={!connected} onClick={() => void run()}>
              Read vehicle info
            </Button>
          }
        >
          {busy ? <Spinner label="Reading mode 09…" /> : null}
          {!vin && !busy ? <EmptyState title="Not read yet">Turn the key to RUN, then read.</EmptyState> : null}
          {saveNote ? <Banner tone="info">{saveNote}</Banner> : null}
          <Line label="VIN" value={vin} />
          <Line label="Calibration ID" value={calid} />
          <Line label="CVN" value={cvn} />
        </Card>
      </div>
      <DetailsCard />
    </div>
  );
}
