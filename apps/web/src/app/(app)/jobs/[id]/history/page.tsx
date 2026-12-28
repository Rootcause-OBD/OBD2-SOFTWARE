"use client";

import Link from "next/link";
import { RecordingReplay } from "@/components/job/RecordingReplay";
import { Banner, ButtonLink, Card } from "@/components/ui";
import { useAuth } from "@/context/auth";
import { useJob } from "@/context/job";

export default function HistoryPage() {
  const { job } = useJob();
  const { token } = useAuth();
  if (!job) return null;
  return (
    <div className="space-y-4">
      <Card
        title="Session history"
        subtitle="Live data recorded on this job. Record from Live data; play back here with no vehicle connected."
        actions={
          <ButtonLink href={`/jobs/${job.id}/live`} size="sm">
            Live data
          </ButtonLink>
        }
      >
        <p className="text-sm text-muted">
          CSV export is on the recording below. Customer-facing numbers stay on the{" "}
          <Link href={`/report/${job.id}`} className="font-semibold underline">
            report
          </Link>
          .
        </p>
      </Card>
      {token ? (
        <RecordingReplay jobId={job.id} token={token} refreshKey={0} view="tiles" />
      ) : (
        <Banner tone="info">Sign in to load recordings.</Banner>
      )}
    </div>
  );
}
