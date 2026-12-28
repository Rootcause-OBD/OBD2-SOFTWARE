"use client";

import { ButtonLink, Card, PageHeader } from "@/components/ui";

const STEPS = [
  { href: "/devices", title: "1. Pair the daemon", body: "On this PC, Devices → Real daemon. Sync the diagnostic lease so Active mode matches your plan." },
  { href: "/devices", title: "2. Connect the adapter", body: "Plug the VLink in, key to RUN (second click, dash lights, engine off). Connect serial-vlink. Accessories-only leaves the ECU asleep." },
  { href: "/jobs/new", title: "3. Start a job", body: "Vehicles & jobs → Start a job. VIN can wait until Vehicle info reads it from the car." },
  { href: "/jobs", title: "4. Scan", body: "Job → Scan. Then Readiness, Freeze frame and Vehicle info. Live data graphs while connected." },
  { href: "/jobs", title: "5. Diagnose and close", body: "Copilot ranks causes. Wiring shows shared nodes. Close out writes the customer report." },
];

export default function HelpPage() {
  return (
    <>
      <PageHeader title="First scan" subtitle="Workshop PC + ELM/VLink. Phone Bluetooth is read-only." />
      <ol className="space-y-3">
        {STEPS.map((s) => (
          <li key={s.title}>
            <Card title={s.title} actions={<ButtonLink href={s.href} size="sm">Open</ButtonLink>}>
              <p className="text-sm text-muted">{s.body}</p>
            </Card>
          </li>
        ))}
      </ol>
      <Card title="If live data is empty" className="mt-4">
        <ul className="list-disc space-y-1 pl-5 text-sm text-muted">
          <li>Key in RUN, not Accessories.</li>
          <li>Leave the protocol on Automatic. The search can take over a minute on older cars.</li>
          <li>Community plan is read-only; clearing codes needs Pro+ and Active mode.</li>
        </ul>
      </Card>
    </>
  );
}
