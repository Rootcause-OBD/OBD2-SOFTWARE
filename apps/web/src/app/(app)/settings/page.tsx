"use client";

import { useRouter } from "next/navigation";
import { Badge, Button, ButtonLink, Card, PageHeader } from "@/components/ui";
import { useTheme } from "@/components/shell/theme";
import { useAuth } from "@/context/auth";
import { ROLE_LABEL, type TeamRole } from "@/lib/api";
import { TIER_LABEL } from "@/lib/entitlements";
import { formatDateTime } from "@/lib/format";
import { AccountUnavailable } from "@/components/shell/AccountUnavailable";

export default function SettingsPage() {
  const { me, signOut } = useAuth();
  const { daylight, toggle } = useTheme();
  const router = useRouter();
  if (!me) return <AccountUnavailable title="Settings" />;

  return (
    <>
      <PageHeader title="Account" subtitle="This technician on this workshop." />
      <div className="grid gap-4 lg:grid-cols-2">
        <Card title="You">
          <dl className="grid grid-cols-[140px_1fr] gap-y-2 text-sm">
            <dt className="text-muted">Name</dt>
            <dd>{me.user.display_name ?? "—"}</dd>
            <dt className="text-muted">Email</dt>
            <dd>{me.user.email ?? "—"}</dd>
            <dt className="text-muted">Last sign-in</dt>
            <dd>{me.user.last_login_at ? formatDateTime(me.user.last_login_at) : "—"}</dd>
            <dt className="text-muted">Role</dt>
            <dd>{ROLE_LABEL[me.workspace.role as TeamRole] ?? me.workspace.role}</dd>
          </dl>
        </Card>
        <Card title="Workshop" actions={<ButtonLink href="/workshop" size="sm">Workshop</ButtonLink>}>
          <dl className="grid grid-cols-[140px_1fr] gap-y-2 text-sm">
            <dt className="text-muted">Name</dt>
            <dd>{me.workspace.name}</dd>
            <dt className="text-muted">Plan</dt>
            <dd>
              <Badge>{TIER_LABEL[me.entitlements.tier]}</Badge>
            </dd>
          </dl>
          <p className="mt-3">
            <ButtonLink href="/workshop/billing" size="sm">
              Plan & billing
            </ButtonLink>
          </p>
        </Card>
        <Card title="Display">
          <Button size="sm" onClick={toggle}>
            {daylight ? "Switch to night mode" : "Switch to daylight mode"}
          </Button>
        </Card>
        <Card title="Session">
          <Button
            size="sm"
            variant="danger"
            onClick={() => {
              signOut();
              router.replace("/signin");
            }}
          >
            Sign out
          </Button>
        </Card>
      </div>
    </>
  );
}
