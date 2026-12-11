// Records live data and gated actions onto a job through POST /sessions/sync,
// which is idempotent on batch_id (safe to retry).

import { api, ApiError, type Job } from "@/lib/api";

export function syntheticSessionId(): string {
  const bytes = new Uint8Array(8);
  crypto.getRandomValues(bytes);
  return `web_${Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("")}`;
}

/** Makes sure the job has a session id to sync against; returns it. */
export async function ensureSyncSession(job: Job, token: string, preferred: string | null): Promise<string> {
  if (job.edge_session_id) return job.edge_session_id;
  const candidates = [preferred, syntheticSessionId()].filter(Boolean) as string[];
  let lastError: unknown = null;
  for (const id of candidates) {
    try {
      const updated = await api<Job>(`/api/v1/jobs/${job.id}`, {
        method: "PATCH",
        body: { edge_session_id: id },
        token,
      });
      if (updated.edge_session_id) return updated.edge_session_id;
    } catch (e) {
      lastError = e;
    }
  }
  // Another tab (or an earlier call) may have attached one already.
  try {
    const fresh = await api<Job>(`/api/v1/jobs/${job.id}`, { token });
    if (fresh.edge_session_id) return fresh.edge_session_id;
  } catch {
    /* fall through */
  }
  throw lastError ?? new Error("Couldn't attach a session to this job.");
}

export interface TelemetryRow {
  time: string;
  pid: number;
  name: string;
  value: number;
  unit: string;
}

export interface AuditRow {
  /** The record's identity in the session's audit log; syncBatch stamps it. */
  seq: number;
  at: string;
  ecu: string;
  service: string;
  tier: "A" | "B";
  outcome: "allowed" | "refused" | "response" | "token_refused" | "logged";
  nrc?: number;
  code?: string;
  detail?: string;
}

/** An audit row before syncBatch gives it its seq. */
export type AuditDraft = Omit<AuditRow, "seq">;

// Audit seqs are unique per session on the server (one row per seq) and reports
// order by seq, so they must be unique and increase with time. Each one is
// millisecond time x 1024 plus a counter, from a high-water mark every tab of this
// origin shares under a Web Lock. Another device on the same job can still pick
// the same number: the server then stores nothing and names the seqs (409), and
// syncBatch re-stamps and resends rather than losing the rows.
const SEQ_KEY = "rootcause.auditSeq";
const SEQ_PER_MS = 1024;
let lastSeq = 0;

function nextSeqs(n: number, floor: number): number[] {
  let stored = 0;
  try {
    stored = Number(globalThis.localStorage?.getItem(SEQ_KEY) ?? 0) || 0;
  } catch {
    /* storage blocked: this tab's counter still keeps its own seqs unique */
  }
  let next = Math.max(Date.now() * SEQ_PER_MS, lastSeq + 1, stored + 1, floor + 1);
  const out: number[] = [];
  for (let i = 0; i < n; i++) out.push(next++);
  lastSeq = next - 1;
  try {
    globalThis.localStorage?.setItem(SEQ_KEY, String(lastSeq));
  } catch {
    /* see above */
  }
  return out;
}

/** Allocates `n` fresh audit seqs, strictly above `floor`. */
export async function allocateAuditSeqs(n: number, floor = 0): Promise<number[]> {
  const locks = (globalThis.navigator as Navigator | undefined)?.locks;
  if (!locks?.request) return nextSeqs(n, floor);
  return locks.request(SEQ_KEY, () => nextSeqs(n, floor));
}

function conflictingSeqs(e: unknown): number[] | null {
  if (!(e instanceof ApiError) || e.status !== 409) return null;
  const seqs = (e.detail as { seqs?: unknown } | null)?.seqs;
  return Array.isArray(seqs) && seqs.every((x) => typeof x === "number") ? (seqs as number[]) : null;
}

const SEQ_RETRIES = 3;

export async function syncBatch(
  token: string,
  sessionId: string,
  rows: { telemetry?: TelemetryRow[]; audit?: AuditDraft[] },
): Promise<void> {
  const drafts = rows.audit ?? [];
  let seqs = await allocateAuditSeqs(drafts.length);
  for (let attempt = 0; ; attempt++) {
    const batch = crypto.getRandomValues(new Uint32Array(2));
    try {
      await api("/api/v1/sessions/sync", {
        token,
        body: {
          batch_id: `web-${Date.now().toString(36)}-${batch[0].toString(36)}${batch[1].toString(36)}`,
          session_id: sessionId,
          watermark_us: Date.now() * 1000,
          telemetry_rows: rows.telemetry ?? [],
          audit_entries: drafts.map((d, i) => ({ ...d, seq: seqs[i] })),
        },
      });
      return;
    } catch (e) {
      const taken = conflictingSeqs(e);
      // Only an audit-seq conflict is retried: the server stored nothing.
      if (!taken || attempt >= SEQ_RETRIES) throw e;
      seqs = await allocateAuditSeqs(drafts.length, Math.max(...seqs, ...taken));
    }
  }
}
