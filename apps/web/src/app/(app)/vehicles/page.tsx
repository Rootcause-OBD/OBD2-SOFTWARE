"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Badge, Banner, ButtonLink, Card, EmptyState, Field, PageHeader, Skeleton } from "@/components/ui";
import { useAuth } from "@/context/auth";
import { ApiError, api, type Job, type JobList } from "@/lib/api";
import { formatDateTime } from "@/lib/format";

function garageKey(j: Job): string {
  return j.vin_redacted || j.vehicle_label || j.id;
}

export default function VehiclesPage() {
  const { token } = useAuth();
  const [data, setData] = useState<JobList | null>(null);
  const [error, setError] = useState<ApiError | null>(null);
  const [query, setQuery] = useState("");

  useEffect(() => {
    api<JobList>("/api/v1/jobs?limit=200", { token })
      .then(setData)
      .catch((e) => setError(e instanceof ApiError ? e : new ApiError(0, String(e))));
  }, [token]);

  const groups = useMemo(() => {
    const map = new Map<string, Job[]>();
    for (const j of data?.jobs ?? []) {
      const k = garageKey(j);
      map.set(k, [...(map.get(k) ?? []), j]);
    }
    const q = query.trim().toLowerCase();
    return [...map.entries()]
      .map(([key, jobs]) => {
        const latest = [...jobs].sort((a, b) => (b.updated_at ?? "").localeCompare(a.updated_at ?? ""))[0];
        return { key, jobs, latest };
      })
      .filter((g) => {
        if (!q) return true;
        return [g.latest.vehicle_label, g.latest.vin_redacted, g.latest.customer_ref, g.latest.vehicle_make, g.latest.vehicle_model]
          .filter(Boolean)
          .some((v) => String(v).toLowerCase().includes(q));
      });
  }, [data, query]);

  return (
    <>
      <PageHeader
        title="Vehicles"
        subtitle="Every VIN or label you've opened a job on. Jobs stay the visit record."
        actions={<ButtonLink href="/jobs/new" variant="primary">Start a job</ButtonLink>}
      />
      <div className="mb-4 max-w-xl">
        <Field label="Search vehicles" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="VIN, plate, make…" />
      </div>
      {error ? <Banner tone="danger">{error.offline ? "You're offline." : error.message}</Banner> : null}
      {!data && !error ? <Skeleton className="h-40" /> : null}
      {data && !groups.length ? (
        <EmptyState title="No vehicles yet" action={<ButtonLink href="/jobs/new">Start a job</ButtonLink>}>
          A vehicle appears here after the first job.
        </EmptyState>
      ) : null}
      <ul className="grid gap-3 md:grid-cols-2">
        {groups.map((g) => (
          <li key={g.key}>
            <Card
              title={g.latest.vehicle_label || "Unnamed vehicle"}
              subtitle={g.latest.vin_redacted ?? "VIN not read"}
              actions={
                <ButtonLink href={`/jobs/${g.latest.id}`} size="sm">
                  Latest job
                </ButtonLink>
              }
            >
              <p className="text-sm text-muted">
                {[g.latest.vehicle_make, g.latest.vehicle_model, g.latest.model_year].filter(Boolean).join(" ") || "Make/model not set"}
              </p>
              <p className="mt-1 text-xs text-muted">
                {g.jobs.length} job{g.jobs.length === 1 ? "" : "s"} · last {g.latest.updated_at ? formatDateTime(g.latest.updated_at) : "—"}
              </p>
              <ul className="mt-2 space-y-1 text-sm">
                {g.jobs.slice(0, 4).map((j) => (
                  <li key={j.id}>
                    <Link href={`/jobs/${j.id}`} className="inline-flex min-h-[44px] items-center gap-2 hover:underline">
                      <Badge tone={j.status === "OPEN" ? "info" : "ok"}>{j.status === "OPEN" ? "Open" : "Closed"}</Badge>
                      {j.customer_ref || j.complaint || "Job"}
                    </Link>
                  </li>
                ))}
              </ul>
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}
