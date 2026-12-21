"use client";

import { Suspense } from "react";
import { DtcCard } from "@/components/job/DtcCard";
import { Card } from "@/components/ui";

export default function ScanPage() {
  return (
    <div className="space-y-4">
      <Card
        title="Scan"
        subtitle="Stored, pending and permanent codes from every module that answers. An empty list is not a pass — check that the scan finished."
      >
        <p className="text-sm text-muted">
          Readiness, freeze frame and VIN are on their own tabs. Clearing codes needs Active mode on Devices.
        </p>
      </Card>
      <Suspense>
        <DtcCard />
      </Suspense>
    </div>
  );
}
