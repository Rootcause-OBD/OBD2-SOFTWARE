"use client";

import { Banner, ButtonLink } from "@/components/ui";
import { useEdge } from "@/context/edge";
import { useJob } from "@/context/job";

export function useVehicleLink() {
  const { job } = useJob();
  const { ready, link } = useEdge();
  const open = job?.status === "OPEN";
  const connected = ready && link?.state === "CONNECTED";
  return { job, open, connected, ready };
}

export function NeedVehicle({ what }: { what: string }) {
  const { connected, open } = useVehicleLink();
  if (!open) return <Banner tone="info">{what} is available on an open job with the vehicle connected.</Banner>;
  if (connected) return null;
  return (
    <Banner tone="info" title="Connect the vehicle" action={<ButtonLink href="/devices" size="sm">Devices</ButtonLink>}>
      {what} needs the adapter connected. Turn the key to RUN (dash lights on).
    </Banner>
  );
}
