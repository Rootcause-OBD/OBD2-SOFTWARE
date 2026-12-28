"use client";

import { useCallback } from "react";
import { useNow } from "@/lib/use-now";
import { useAuth } from "@/context/auth";
import { useEdge, type DiagRequest } from "@/context/edge";
import { EdgeRequestError } from "@/lib/edge-client";
import { gatedRule } from "@/lib/edge-protocol";
import { ensureSyncSession, syncBatch, type AuditDraft } from "@/lib/job-sync";
import { bytesOf, hexId, nrcText } from "@obd2/core/diag";
import type { Job } from "@/lib/api";
import type { DiagCommandResponse, SafetyConfirmResponse } from "@/types/edge-protocol";
import type { LiveReadings } from "@/components/safety/SafetyConfirmModal";

export interface GatedStep extends DiagRequest {
  label: string;
  module: string;
}

export interface GatedResult {
  step: GatedStep;
  ok: boolean;
  response: DiagCommandResponse | null;
  grant: SafetyConfirmResponse | null;
  message: string;
}

/** Policy tier for a request (safety_policy.json); null when not gated. */
export function tierFor(req: DiagRequest): "A" | "B" | null {
  const b = bytesOf(req.payloadHex);
  // Match the daemon: only UDS masks suppressPosRspMsgIndicationBit (0x7F).
  // KWP2000 keeps the raw sub-function (e.g. programming session 0x85).
  const sub =
    b.length > 1 ? (req.protocol === "UDS" ? b[1] & 0x7f : b[1]) : null;
  const rule = gatedRule(req.protocol, b[0], sub);
  return rule ? rule.tier : null;
}

export function useLiveReadings(): LiveReadings {
  const { pids, pidSeenAt, link } = useEdge();
  const now = useNow(500);
  const age = (pid: number) => {
    const at = pidSeenAt.get(pid);
    return at === undefined ? null : Math.max(0, now - at);
  };
  const batteryPid = pids.get(0x42);
  const adapterAge =
    link?.batteryV != null && link.batterySeenAt != null
      ? Math.max(0, now - link.batterySeenAt)
      : null;
  return {
    speedKmh: pids.get(0x0d)?.value ?? null,
    rpm: pids.get(0x0c)?.value ?? null,
    batteryV: batteryPid?.value ?? link?.batteryV ?? null,
    speedAgeMs: age(0x0d),
    rpmAgeMs: age(0x0c),
    // Prefer PID 0x42 age; otherwise age the last AdapterStatus battery sample.
    batteryAgeMs: batteryPid ? age(0x42) : adapterAge,
  };
}

/**
 * Runs gated requests the only way the daemon allows: a single-use safety
 * token per request (SafetyConfirmRequest), then the request with that token.
 * Each outcome is recorded on the job's audit trail. `stopped` is checked
 * before anything is sent, so a stop skips every step still to come.
 */
export function useGatedRunner(job: Job | null) {
  const edge = useEdge();
  const { token } = useAuth();

  const record = useCallback(
    async (rows: AuditDraft[]) => {
      if (!job || !token || !rows.length || job.status !== "OPEN") return;
      try {
        const sid = await ensureSyncSession(job, token, edge.snapshot.hello?.session_id ?? null);
        await syncBatch(token, sid, { audit: rows });
      } catch (e) {
        console.warn("couldn't record the action on the job", e);
      }
    },
    [job, token, edge.snapshot.hello],
  );

  const run = useCallback(
    async (steps: GatedStep[], ack: string, stopped: () => boolean = () => false): Promise<GatedResult[]> => {
      const results: GatedResult[] = [];
      const audit: AuditDraft[] = [];
      for (const step of steps) {
        if (stopped()) break;
        const tier = tierFor(step) ?? "A";
        const service = `${step.protocol} 0x${step.payloadHex.slice(0, 2)}`;
        const ecu = `${step.module} ${hexId(step.tx)}`;
        let grant: SafetyConfirmResponse | null = null;
        try {
          grant = await edge.requestSafetyToken({ ...step, ack });
          // Stopped while the token was being issued: leave it unused.
          if (stopped()) break;
          const response = await edge.diag({ ...step, safetyToken: grant.safety_token, timeoutMs: step.timeoutMs ?? 30_000 });
          const ok = response.positive;
          results.push({
            step,
            ok,
            response,
            grant,
            message: ok ? "Done." : nrcText(response.nrc?.code ?? 0x10, response.nrc?.name),
          });
          audit.push({
            at: new Date().toISOString(),
            ecu,
            service,
            tier,
            outcome: ok ? "allowed" : "response",
            nrc: response.nrc?.code,
            detail: `${step.label}: ${ok ? "positive response" : `NRC 0x${(response.nrc?.code ?? 0).toString(16)}`}`,
          });
        } catch (e) {
          const err = e instanceof EdgeRequestError ? e : null;
          // Plain words first, then the daemon's code for support and the audit trail.
          const message = err ? `${err.message} (${err.code}) ${err.hint}` : String(e);
          results.push({ step, ok: false, response: null, grant, message });
          audit.push({
            at: new Date().toISOString(),
            ecu,
            service,
            tier,
            outcome: grant ? "refused" : "token_refused",
            code: err?.code,
            detail: `${step.label}: ${err?.message ?? "failed"}`,
          });
          // A refused token means the conditions aren't met: stop the batch.
          break;
        }
      }
      void record(audit);
      return results;
    },
    [edge, record],
  );

  return { run, record };
}
