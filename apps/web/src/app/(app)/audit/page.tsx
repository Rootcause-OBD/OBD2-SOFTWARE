"use client";

import { useEffect, useState } from "react";
import { Banner, Card, EmptyState, PageHeader, Skeleton } from "@/components/ui";
import { useAuth } from "@/context/auth";
import { ApiError, api, type Team } from "@/lib/api";
import { can } from "@/lib/permissions";
import { describeAuditEvent } from "@/lib/team";
import { formatDateTime } from "@/lib/format";
import { AccountUnavailable } from "@/components/shell/AccountUnavailable";

export default function AuditPage() {
  const { me, token } = useAuth();
  const [team, setTeam] = useState<Team | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    api<Team>("/api/v1/team", { token })
      .then(setTeam)
      .catch((e) => setError(e instanceof ApiError && e.offline ? "You're offline." : e instanceof Error ? e.message : String(e)));
  }, [token]);

  if (!me) return <AccountUnavailable title="Activity" />;
  const allowed = can(me, "VIEW_TEAM_AUDIT");
  const history = team?.history ?? [];

  return (
    <>
      <PageHeader title="Activity log" subtitle="Workshop membership changes. Vehicle gated-command audit stays on the PC (edge-daemon diagnostics bundle)." />
      {!allowed ? (
        <Banner tone="info">Only the owner or a lead technician can read workshop activity.</Banner>
      ) : null}
      {error ? <Banner tone="danger">{error}</Banner> : null}
      {!team && !error ? <Skeleton className="h-40" /> : null}
      {allowed ? (
        <Card title="Team history">
          {!history.length ? (
            <EmptyState title="Nothing recorded yet">Invites, role changes and site edits appear here.</EmptyState>
          ) : (
            <ul className="divide-y divide-line">
              {history.map((e) => (
                <li key={e.id} className="flex min-h-[44px] flex-wrap items-baseline justify-between gap-2 py-2 text-sm">
                  <span>{describeAuditEvent(e)}</span>
                  <span className="text-xs text-muted">{e.at ? formatDateTime(e.at) : ""}</span>
                </li>
              ))}
            </ul>
          )}
        </Card>
      ) : null}
    </>
  );
}
