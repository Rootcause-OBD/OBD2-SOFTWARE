"use client";

import Link from "next/link";
import { useEffect, useMemo, useState } from "react";
import { Badge, Banner, ButtonLink, Card, EmptyState, PageHeader, Skeleton } from "@/components/ui";
import { TeamCard } from "@/components/team/TeamCard";
import { useAuth } from "@/context/auth";
import { ApiError, api, type JobList, type Team } from "@/lib/api";
import { TIER_LABEL } from "@/lib/entitlements";
import { AccountUnavailable } from "@/components/shell/AccountUnavailable";

export default function FleetPage() {
  const { me, token } = useAuth();
  const [team, setTeam] = useState<Team | null>(null);
  const [jobs, setJobs] = useState<JobList | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    Promise.all([
      api<Team>("/api/v1/team", { token }),
      api<JobList>("/api/v1/jobs?status=OPEN&limit=50", { token }),
    ])
      .then(([t, j]) => {
        setTeam(t);
        setJobs(j);
      })
      .catch((e) => setError(e instanceof ApiError && e.offline ? "You're offline." : e instanceof Error ? e.message : String(e)));
  }, [token]);

  const bySite = useMemo(() => {
    const sites = team?.sites ?? [];
    if (!sites.length) return [{ id: "default", name: me?.workspace.name ?? "Workshop", jobs: jobs?.jobs ?? [] }];
    return sites.map((s) => ({
      id: s.id,
      name: s.name,
      jobs: jobs?.jobs ?? [],
    }));
  }, [team, jobs, me]);

  if (!me) return <AccountUnavailable title="Fleet" />;

  return (
    <>
      <PageHeader
        title="Fleet"
        subtitle={`${me.workspace.name} · ${TIER_LABEL[me.entitlements.tier]} · ${me.entitlements.sites} site${me.entitlements.sites === 1 ? "" : "s"}`}
        actions={<ButtonLink href="/workshop/billing" size="sm">Plan</ButtonLink>}
      />
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {!team && !error ? <Skeleton className="h-40" /> : null}
      <div className="mb-4 grid gap-3 md:grid-cols-3">
        <Card title="Open jobs">
          <p className="text-2xl font-extrabold tabular">{jobs?.open ?? "—"}</p>
        </Card>
        <Card title="Sites">
          <p className="text-2xl font-extrabold tabular">
            {team?.sites_cap.used ?? 1}/{me.entitlements.sites}
          </p>
        </Card>
        <Card title="Seats">
          <p className="text-2xl font-extrabold tabular">
            {team ? `${team.seats.used}/${team.seats.limit}` : "—"}
          </p>
        </Card>
      </div>
      <div className="grid gap-4 xl:grid-cols-[1.4fr_1fr]">
        <div className="space-y-4">
          {bySite.map((s) => (
            <Card key={s.id} title={s.name} subtitle="Open work at this site">
              {s.jobs.length ? (
                <ul className="divide-y divide-line">
                  {s.jobs.map((j) => (
                    <li key={j.id}>
                      <Link href={`/jobs/${j.id}`} className="flex min-h-[44px] items-center justify-between gap-2 py-2 hover:underline">
                        <span>{j.vehicle_label || "Unnamed"}</span>
                        <Badge tone="info">Open</Badge>
                      </Link>
                    </li>
                  ))}
                </ul>
              ) : (
                <EmptyState title="No open jobs">Start a job from Vehicles.</EmptyState>
              )}
            </Card>
          ))}
        </div>
        <TeamCard />
      </div>
    </>
  );
}
