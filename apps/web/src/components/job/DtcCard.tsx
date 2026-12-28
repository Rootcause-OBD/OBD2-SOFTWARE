"use client";

import { useSearchParams } from "next/navigation";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ActiveModeNotice } from "@/components/edge/ActiveModeNotice";
import { SafetyConfirmModal } from "@/components/safety/SafetyConfirmModal";
import { tierFor, useGatedRunner, useLiveReadings, type GatedResult, type GatedStep } from "@/components/safety/useGated";
import { useScanTargets } from "@/components/job/useScanTargets";
import { Badge, Banner, Button, Card, EmptyState, Mono, Spinner, type Tone } from "@/components/ui";
import { useEdge } from "@/context/edge";
import { useJob } from "@/context/job";
import { hexId, udsStatusWords } from "@obd2/core/diag";
import { describeDtc } from "@obd2/core/dtc-library";
import { formatTime } from "@/lib/format";
import { buildPlan, discover } from "@/lib/module-discovery";
import { clearConfirmed, emissionsAddress, mergeJobDtcs, nothingAnswered, scanModule, type ModuleResult, type ScanTarget } from "@/lib/scan";
import type { JobDtc } from "@/lib/api";

const STATUS_TONE: Record<string, Tone> = {
  confirmed: "danger",
  stored: "danger",
  permanent: "warn",
  pending: "warn",
  history: "neutral",
  cleared: "ok",
};

const OUTCOME: Record<ModuleResult["outcome"], [Tone, string]> = {
  codes: ["danger", "Codes"],
  clear: ["ok", "No codes"],
  refused: ["warn", "Refused"],
  no_response: ["neutral", "No response"],
  error: ["danger", "Error"],
  other_network: ["info", "Other network"],
};

type ScanProgress = { phase: "find" | "read"; done: number; total: number; current: string; found: number };

export function DtcCard() {
  const { job, update, scan, setScan, setCleared } = useJob();
  const edge = useEdge();
  const { targets, unscannable, virtual, modules: registryModules, family } = useScanTargets(job);
  const live = useLiveReadings();
  const { run } = useGatedRunner(job);
  const params = useSearchParams();
  const [scanning, setScanning] = useState<ScanProgress | null>(null);
  const [scanNotes, setScanNotes] = useState<string[]>([]);
  const stopRef = useRef<AbortController | null>(null);
  const [scanError, setScanError] = useState<string | null>(null);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [clearOpen, setClearOpen] = useState(false);
  const [clearBusy, setClearBusy] = useState(false);
  const clearStop = useRef(false);
  const [clearStopping, setClearStopping] = useState(false);
  const [clearError, setClearError] = useState<string | null>(null);
  const [clearResults, setClearResults] = useState<GatedResult[] | null>(null);
  // How many steps the clear was asked to run; the step list is rebuilt from the verification rescan.
  const [clearExpected, setClearExpected] = useState(0);
  const autoScanned = useRef(false);

  const connected = edge.ready && edge.link?.state === "CONNECTED";
  const open = job?.status === "OPEN";

  /**
   * Scans the vehicle. With no list: virtual adapters scan the simulator's
   * modules; real vehicles first find every module that answers (discovery),
   * then read codes from each. With a list (e.g. verifying a clear), only
   * those modules are read again.
   */
  const runScan = useCallback(
    async (given?: ScanTarget[]) => {
      if (!job) return [];
      setScanError(null);
      setSaveError(null);
      const stop = new AbortController();
      stopRef.current = stop;
      let list: ScanTarget[] = given ?? targets;
      let elsewhere: ModuleResult[] = [];
      const notes: string[] = [];
      const elm = edge.link?.adapter?.kind === "STN_ELM" || (edge.link?.adapterId ?? "").startsWith("serial-");
      if (!given && elm) {
        list = [{ module: "ENGINE", ...emissionsAddress(edge.link?.protocol), protocol: null, obd: true }];
        notes.push("This adapter is ELM/J1850: scan is OBD modes on the engine, not a UDS address sweep.");
      } else if (!given && !virtual) {
        const plan = buildPlan({ family, registryModules, protocol: edge.link?.protocol });
        elsewhere = plan.elsewhere;
        notes.push(...plan.notes);
        const found = await discover((r) => edge.diag(r), plan, {
          signal: stop.signal,
          onProgress: (p) => setScanning({ phase: "find", done: p.done, total: p.total, current: p.current, found: p.found }),
        });
        list = found.found;
        notes.push(...found.notes);
      }
      const results: ModuleResult[] = [];
      for (let i = 0; i < list.length; i += 1) {
        if (stop.signal.aborted && !given) break;
        setScanning({ phase: "read", done: i, total: list.length, current: list[i].module, found: list.length });
        results.push(await scanModule((r) => edge.diag(r), list[i], edge.link?.protocol));
      }
      results.push(...elsewhere);
      stopRef.current = null;
      setScanNotes(given ? scanNotes : notes);
      setScan({ at: Date.now(), results });
      // A code read now ends an earlier confirmed clear; only another clear can confirm it again.
      if (results.some((r) => r.dtcs.some((d) => d.status !== "history"))) setCleared(false);
      if (nothingAnswered(results)) {
        setScanError("No module answered. Check the ignition is on and the adapter is seated, then scan again.");
      }
      const dtcs: JobDtc[] = results.flatMap((r) =>
        r.dtcs.map((d) => ({
          code: d.code,
          module: d.module,
          status: d.status,
          source: d.source,
          description: describeDtc(d.code).description.slice(0, 200),
          status_byte: d.statusByte,
        })),
      );
      if (job.status === "OPEN") {
        try {
          await update({ dtcs: mergeJobDtcs(job.dtcs ?? [], results, dtcs) });
        } catch (e) {
          setSaveError(e instanceof Error ? e.message : "Couldn't save the codes to the job.");
        }
      }
      // Only now can another scan start: two at once could save, or confirm a clear, out of order.
      setScanning(null);
      return results;
    },
    [job, targets, virtual, family, registryModules, edge, setScan, setCleared, update, scanNotes],
  );

  useEffect(() => {
    if (autoScanned.current || !connected || !open || unscannable) return;
    if (virtual && !targets.length) return;
    if (params.get("scan") !== "1") return;
    autoScanned.current = true;
    void runScan();
  }, [connected, open, targets, virtual, unscannable, params, runScan]);

  const clearSteps: GatedStep[] = useMemo(() => {
    const steps: GatedStep[] = [];
    const withCodes = (scan?.results ?? []).filter((r) => r.outcome === "codes");
    for (const r of withCodes) {
      const t = r.target;
      if (t.obd) steps.push({ label: `Clear emissions codes (OBD 04) on ${t.module}`, module: t.module, tx: t.tx, rx: t.rx, protocol: "OBD", payloadHex: "04" });
      if (t.protocol === "UDS") steps.push({ label: `Clear codes (UDS 14) on ${t.module}`, module: t.module, tx: t.tx, rx: t.rx, protocol: "UDS", payloadHex: "14FFFFFF" });
      if (t.protocol === "KWP2000") steps.push({ label: `Clear codes (KWP 14) on ${t.module}`, module: t.module, tx: t.tx, rx: t.rx, protocol: "KWP2000", payloadHex: "14FF00" });
    }
    return steps;
  }, [scan]);

  const clearTier = clearSteps.some((s) => tierFor(s) === "B") ? "B" : "A";
  const activeMode = edge.link?.safetyMode === "ACTIVE_CONFIRMED";
  const modules = [...new Set(clearSteps.map((s) => s.module))];

  const doClear = async () => {
    clearStop.current = false;
    setClearStopping(false);
    setClearBusy(true);
    setClearError(null);
    setClearExpected(clearSteps.length);
    const results = await run(
      clearSteps,
      `Clear diagnostic trouble codes on ${modules.join(", ")}. Freeze-frame data and readiness monitors reset.`,
      () => clearStop.current,
    );
    setClearResults(results);
    setClearBusy(false);
    const failed = results.filter((r) => !r.ok);
    if (failed.length || results.length < clearSteps.length) {
      const skipped = clearSteps.length - results.length;
      setClearError(
        [
          ...failed.map((f) => `${f.step.module}: ${f.message}`),
          ...(clearStop.current && skipped > 0 ? [`Stopped. ${skipped} of ${clearSteps.length} clear commands were not sent.`] : []),
        ].join(" "),
      );
      if (!results.some((r) => r.ok)) return;
    }
    setClearOpen(false);
    // Verify by reading the codes back from the modules found by the last scan.
    const after = await runScan((scan?.results ?? []).filter((r) => r.outcome !== "other_network").map((r) => r.target));
    const remaining = after.flatMap((r) => r.dtcs).filter((d) => d.status !== "history");
    // Only the modules that were cleared must prove it: another one staying silent says nothing about them.
    const wasCleared = new Set(clearSteps.map((s) => `${s.tx}:${s.rx}`));
    setCleared(
      failed.length === 0 && results.length === clearSteps.length && remaining.length === 0 &&
        clearConfirmed(after.filter((r) => wasCleared.has(`${r.target.tx}:${r.target.rx}`))),
    );
  };

  const storedDtcs = job?.dtcs ?? [];
  const answeredCount = (scan?.results ?? []).filter((r) => r.outcome === "codes" || r.outcome === "clear" || r.outcome === "refused" || r.partial).length;
  const showResults = scan?.results ?? null;

  return (
    <Card
      title="Diagnostic trouble codes"
      subtitle={
        scan
          ? `Scanned ${formatTime(scan.at)} · ${answeredCount} module${answeredCount === 1 ? "" : "s"} answered`
          : storedDtcs.length
            ? "Saved on this job"
            : "Scan reachable modules for the fault-code types they report."
      }
      actions={
        open ? (
          <>
            <Button
              variant="blue"
              size="sm"
              busy={!!scanning}
              disabled={!connected || unscannable || (virtual && !targets.length)}
              onClick={() => void runScan()}
            >
              {scan ? "Scan again" : "Scan all modules"}
            </Button>
            {scanning?.phase === "find" ? (
              <Button size="sm" variant="ghost" onClick={() => stopRef.current?.abort()}>
                Stop search
              </Button>
            ) : null}
            <Button
              variant="danger"
              size="sm"
              disabled={!connected || !activeMode || !clearSteps.length || !!scanning}
              onClick={() => {
                setClearError(null);
                setClearResults(null);
                setClearOpen(true);
              }}
              title={!activeMode ? "Needs Active mode" : !clearSteps.length ? "Scan first; only modules with codes are cleared" : undefined}
            >
              Clear codes
            </Button>
          </>
        ) : null
      }
    >
      <div className="space-y-4">
        {open && connected && clearSteps.length ? <ActiveModeNotice what="Clearing codes" /> : null}
        {unscannable ? (
          <Banner tone="info">This virtual vehicle is on a K-line bus, which the app can&apos;t scan yet. Use OBD live data instead.</Banner>
        ) : null}
        {scanning ? (
          <div className="rounded-lg border border-line bg-raised p-3">
            <Spinner
              label={
                scanning.phase === "find"
                  ? `Finding modules: checked ${scanning.done} of ${scanning.total} addresses, ${scanning.found} found so far…`
                  : `Reading codes from ${scanning.current} (${scanning.done + 1} of ${scanning.total})…`
              }
            />
          </div>
        ) : null}
        {!scanning && scanNotes.length ? (
          <Banner tone="info" title="About this scan">
            <ul className="list-disc space-y-0.5 pl-4">
              {scanNotes.map((n) => (
                <li key={n}>{n}</li>
              ))}
            </ul>
          </Banner>
        ) : null}
        {scanError ? <Banner tone="warn">{scanError}</Banner> : null}
        {saveError ? <Banner tone="danger" title="Codes read but not saved">{saveError}</Banner> : null}
        {clearResults && !clearOpen ? (
          clearResults.every((r) => r.ok) && clearResults.length === clearExpected ? (
            <Banner tone="ok" title="Codes cleared">
              Every module confirmed the clear. The scan above shows what&apos;s left (codes can return if the fault is still there).
            </Banner>
          ) : (
            <Banner tone="danger" title="Not every module cleared">
              {clearResults.filter((r) => !r.ok).map((r) => `${r.step.module}: ${r.message}`).join(" ") ||
                clearError ||
                "Stopped before every module was cleared. Scan again to see what's left."}
            </Banner>
          )
        ) : null}

        {showResults ? (
          <ul className="grid gap-2 sm:grid-cols-2 lg:grid-cols-3">
            {showResults.map((r) => {
              const [tone, text] = OUTCOME[r.outcome];
              return (
                <li key={`${r.target.module}-${r.target.tx}-${r.target.rx}`} className="rounded-lg border border-line bg-raised p-2.5">
                  <div className="flex items-center justify-between gap-2">
                    <span className="min-w-0 text-sm font-semibold">
                      {r.target.module}
                      {r.target.name && r.target.name !== r.target.module ? (
                        <span className="block truncate text-xs font-normal text-muted">{r.target.name}</span>
                      ) : null}
                    </span>
                    <Badge tone={tone}>{r.outcome === "codes" ? `${r.dtcs.length} code${r.dtcs.length === 1 ? "" : "s"}` : text}</Badge>
                  </div>
                  {r.outcome === "other_network" && !r.target.tx ? null : (
                    <p className="mt-0.5 font-mono text-[11px] text-faint">
                      {hexId(r.target.tx)} → {hexId(r.target.rx)} · {[r.target.obd ? "OBD" : null, r.target.protocol].filter(Boolean).join(" + ")}
                      {r.target.discovered ? <span className="ml-1 font-sans">· found by address search</span> : null}
                    </p>
                  )}
                  {r.partial || (r.outcome !== "codes" && r.outcome !== "clear") ? <p className="mt-1 text-xs text-muted">{r.message}</p> : null}
                </li>
              );
            })}
          </ul>
        ) : null}

        {storedDtcs.length ? (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm sm:min-w-[640px]">
              <thead className="text-xs text-muted">
                <tr className="border-b border-line">
                  <th className="py-2 pr-3 font-semibold">Code</th>
                  <th className="py-2 pr-3 font-semibold">Description</th>
                  <th className="hidden py-2 pr-3 font-semibold sm:table-cell">Module</th>
                  <th className="hidden py-2 pr-3 font-semibold sm:table-cell">Status</th>
                  <th className="hidden py-2 font-semibold sm:table-cell">Read by</th>
                </tr>
              </thead>
              <tbody>
                {storedDtcs.map((d) => {
                  const info = describeDtc(d.code);
                  return (
                    <tr key={`${d.module}-${d.code}`} className="border-b border-line last:border-0 align-top">
                      <td className="py-2 pr-3">
                        <Mono className="font-bold">{d.code}</Mono>
                      </td>
                      <td className="py-2 pr-3">
                        <span className={info.kind === "generic" ? "" : "text-muted"}>{info.description}</span>
                        {/* On a phone the status can't sit in a column that starts off screen. */}
                        <span className="mt-1 flex flex-wrap items-center gap-2 text-xs text-muted sm:hidden">
                          <Badge tone={STATUS_TONE[d.status] ?? "neutral"}>{d.status || "—"}</Badge>
                          {[d.module, d.source].filter(Boolean).join(" · ")}
                        </span>
                        {d.status_byte !== null ? (
                          <span className="mt-0.5 block text-[11px] text-faint">
                            {d.status === "cleared" ? "Before clearing: " : ""}
                            {udsStatusWords(d.status_byte).join(", ")}
                          </span>
                        ) : null}
                      </td>
                      <td className="hidden py-2 pr-3 sm:table-cell">{d.module || "—"}</td>
                      <td className="hidden py-2 pr-3 sm:table-cell">
                        <Badge tone={STATUS_TONE[d.status] ?? "neutral"}>{d.status || "—"}</Badge>
                      </td>
                      <td className="hidden py-2 text-xs text-muted sm:table-cell">{d.source}</td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        ) : !scanning ? (
          <EmptyState title={scan ? "No codes shown" : "No codes recorded yet"}>
            {scan
              ? "No codes returned from completed reads. Check the module results above for any incomplete or unsupported reads."
              : connected
                ? "Run a scan to check the modules this adapter can reach."
                : open
                  ? "Connect the vehicle, then scan."
                  : "This job was closed without any codes recorded."}
          </EmptyState>
        ) : null}
      </div>

      <SafetyConfirmModal
        open={clearOpen}
        action="Clear diagnostic trouble codes"
        target={modules.map((m) => {
          const s = clearSteps.find((x) => x.module === m)!;
          return `${m} (${hexId(s.tx)})`;
        }).join(", ")}
        consequence="Erases stored codes and freeze-frame data, and resets readiness monitors. The check-engine light goes out until a fault is detected again. Write the codes down first (they're saved on this job)."
        tier={clearTier}
        checklist={["Codes are recorded on this job", "Ignition on, engine off"]}
        live={live}
        busy={clearBusy}
        error={clearError}
        confirmLabel={`Hold to clear ${modules.length} module${modules.length === 1 ? "" : "s"}`}
        onCancel={() => setClearOpen(false)}
        onStop={() => {
          clearStop.current = true;
          setClearStopping(true);
        }}
        stopping={clearStopping}
        onConfirm={() => void doClear()}
      />
    </Card>
  );
}
