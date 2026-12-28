"use client";

import Link from "next/link";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Gauge } from "@/components/charts/Gauge";
import { Sparkline } from "@/components/charts/LineChart";
import { Oscilloscope } from "@/components/charts/Oscilloscope";
import { RecordingReplay, type ReadingsView } from "@/components/job/RecordingReplay";
import { Badge, Banner, Button, ButtonLink, Card, EmptyState, Select, Spinner } from "@/components/ui";
import { useAuth } from "@/context/auth";
import { PID_WINDOW_MS, useEdge, type PidSeries } from "@/context/edge";
import { useJob } from "@/context/job";
import { formatNumber, formatReading } from "@/lib/format";
import { ensureSyncSession, syncBatch, type TelemetryRow } from "@/lib/job-sync";
import { useNow } from "@/lib/use-now";

/** Task 4.1 scope: RPM, MAF, STFT/LTFT B1/B2, ECT, IAT. */
const DEFAULT_CHARTS = [0x0c, 0x10, 0x06, 0x07, 0x08, 0x09, 0x05, 0x0f];
const MAX_CHARTS = 8;
const ALERT_TONE = { RED: "danger", AMBER: "warn", INFO: "info" } as const;
const ALERT_WORD = { RED: "Critical", AMBER: "Check", INFO: "Info" } as const;
const WINDOWS = [
  { ms: 30_000, label: "30 s" },
  { ms: 60_000, label: "1 min" },
  { ms: 120_000, label: "2 min" },
];
const FLUSH_MS = 5_000;
/** No sample for this long while connected counts as a stalled stream (A-DES-2). */
const STALL_MS = 2_000;

function pidLabel(pid: number) {
  return `0x${pid.toString(16).toUpperCase().padStart(2, "0")}`;
}

export default function LivePage() {
  const { job, reload } = useJob();
  const { token } = useAuth();
  const edge = useEdge();
  const connected = edge.ready && edge.link?.state === "CONNECTED";
  const [charts, setCharts] = useState<number[]>(DEFAULT_CHARTS);
  const [windowMs, setWindowMs] = useState(60_000);
  const [paused, setPaused] = useState<number | null>(null);
  const [view, setView] = useState<ReadingsView>("tiles");
  // Bumped when a recording stops, so the replay below loads what was just saved.
  const [savedAt, setSavedAt] = useState(0);

  // Recording to the job: one sample per PID per second, flushed every 5 s.
  const [recording, setRecording] = useState(false);
  const [recorded, setRecorded] = useState(0);
  const [recordError, setRecordError] = useState<string | null>(null);
  const buffer = useRef<TelemetryRow[]>([]);
  const lastKept = useRef<Map<number, number>>(new Map());
  const sessionId = useRef<string | null>(null);

  // eslint-disable-next-line react-hooks/exhaustive-deps
  const series: PidSeries[] = useMemo(() => [...(edge.pidHistory.current?.values() ?? [])].sort((a, b) => a.pid - b.pid), [edge.pidTick, edge.pidHistory]);
  const clock = useNow(250);
  const now = paused ?? clock;

  useEffect(() => {
    if (!recording) return;
    for (const [pid, s] of edge.pids) {
      const t = Math.floor(s.timestamp_us / 1000);
      const prev = lastKept.current.get(pid) ?? 0;
      if (t - prev < 1000) continue;
      lastKept.current.set(pid, t);
      buffer.current.push({ time: new Date(t).toISOString(), pid, name: s.name, value: s.value, unit: s.unit });
    }
  }, [edge.pids, recording]);

  const flush = useCallback(async () => {
    if (!job || !token || !buffer.current.length) return;
    const rows = buffer.current.splice(0, buffer.current.length);
    try {
      if (!sessionId.current) sessionId.current = await ensureSyncSession(job, token, edge.snapshot.hello?.session_id ?? null);
      await syncBatch(token, sessionId.current, { telemetry: rows });
      setRecorded((n) => n + rows.length);
      setRecordError(null);
    } catch (e) {
      // Keep the rows for the next attempt (bounded to ~10 minutes of data).
      buffer.current.unshift(...rows.slice(-6000));
      setRecordError(e instanceof Error ? e.message : "Couldn't save live data.");
    }
  }, [job, token, edge.snapshot.hello]);

  // Keeps going after Stop while a failed save still has readings to send.
  const retrying = recordError !== null;
  useEffect(() => {
    if (!recording && !retrying) return;
    const t = setInterval(() => void flush(), FLUSH_MS);
    return () => clearInterval(t);
  }, [recording, retrying, flush]);

  // Leaving the tab ends the recording: send the last few seconds first.
  const flushRef = useRef(flush);
  useEffect(() => {
    flushRef.current = flush;
  }, [flush]);
  useEffect(() => () => void flushRef.current(), []);

  useEffect(() => {
    if (recording && !connected) {
      setRecording(false);
      void flush();
    }
  }, [recording, connected, flush]);

  const stop = async () => {
    setRecording(false);
    await flush();
    setSavedAt(Date.now());
    void reload();
  };

  if (!job) return null;
  const open = job.status === "OPEN";

  const viewSwitch = (
    <div role="group" aria-label="Show readings as" className="inline-flex rounded-lg border border-line p-0.5">
      {(["tiles", "gauges"] as const).map((v) => (
        <button
          key={v}
          type="button"
          aria-pressed={view === v}
          onClick={() => setView(v)}
          className={`min-h-[40px] rounded-md px-3 text-sm font-semibold ${view === v ? "bg-raised text-text" : "text-muted hover:text-text"}`}
        >
          {v === "tiles" ? "Tiles" : "Gauges"}
        </button>
      ))}
    </div>
  );
  const replay = job.edge_session_id ? (
    <RecordingReplay jobId={job.id} token={token} refreshKey={savedAt} view={view} />
  ) : null;

  if (!connected) {
    return (
      <div className="space-y-4">
        <EmptyState title="No live data" action={<Link href="/devices" className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center text-sm font-semibold text-accent-ink underline">Connect a device</Link>}>
          Live data streams while a vehicle is connected. {edge.ready ? "Choose an adapter on Devices." : "The diagnostic daemon isn't connected."}
          {job.edge_session_id ? " Anything recorded to this job can be replayed below." : ""}
        </EmptyState>
        {replay ? <div className="flex justify-end">{viewSwitch}</div> : null}
        {replay}
      </div>
    );
  }

  const stalledFor = edge.lastSampleAt !== null ? clock - edge.lastSampleAt : null;
  const stalled = !paused && stalledFor !== null && stalledFor > STALL_MS;
  const bySeries = new Map(series.map((s) => [s.pid, s]));
  const chartSeries = charts.map((pid) => bySeries.get(pid)).filter(Boolean) as PidSeries[];

  return (
    <div className="space-y-4">
      {/* INFO results (e.g. "audit consistent") stay on the overview; the live page flags what needs a test. */}
      {edge.alerts.filter((a) => a.severity !== "INFO").map((a) => (
        <Banner key={a.rule_id} tone={ALERT_TONE[a.severity]} title={`${ALERT_WORD[a.severity]}: ${a.title}`}>
          {a.recommended_test}
        </Banner>
      ))}
      {stalled ? (
        <Banner tone="warn" title="Live data has stopped">
          No new readings for {Math.round((stalledFor ?? 0) / 1000)} s. The charts show the last values received. Check the
          adapter is still plugged in and the ignition is on.
        </Banner>
      ) : edge.lastSampleAt === null ? (
        <Banner tone="info">Waiting for the first reading from the vehicle…</Banner>
      ) : null}
      <Card
        title="Live data"
        subtitle={`${series.length} PID${series.length === 1 ? "" : "s"} streaming from ${edge.link?.adapter?.display_name ?? edge.link?.adapterId}`}
        actions={
          <>
            {viewSwitch}
            <Select
              label="Window"
              hideLabel
              value={String(windowMs)}
              onChange={(e) => setWindowMs(Number(e.target.value))}
              options={WINDOWS.map((w) => ({ value: String(w.ms), label: w.label }))}
            />
            <Button size="sm" variant="ghost" onClick={() => setPaused(paused ? null : Date.now())} aria-pressed={!!paused}>
              {paused ? "Resume" : "Pause"}
            </Button>
            {open ? (
              recording ? (
                <Button size="sm" variant="danger" onClick={() => void stop()}>
                  Stop recording
                </Button>
              ) : (
                <Button
                  size="sm"
                  variant="blue"
                  onClick={() => {
                    lastKept.current = new Map();
                    setRecordError(null);
                    setRecording(true);
                  }}
                >
                  Record to job
                </Button>
              )
            ) : null}
            <ButtonLink href={job ? `/jobs/${job.id}/history` : "/jobs"} size="sm">
              History
            </ButtonLink>
          </>
        }
      >
        <div className="space-y-3">
          {recording ? (
            <Banner tone="info" title="Recording">
              Saving one reading per PID per second to this job · {formatNumber(recorded)} saved
              {buffer.current.length ? `, ${buffer.current.length} waiting` : ""}.
            </Banner>
          ) : recorded ? (
            <Banner tone="ok">{formatNumber(recorded)} readings saved to this job. Replay them below; they also appear in the report.</Banner>
          ) : null}
          {recordError ? <Banner tone="warn" title="Recording paused on an error; retrying">{recordError}</Banner> : null}
          {paused ? <Banner tone="neutral">Charts paused. Data is still being collected.</Banner> : null}
          {!series.length ? (
            <Spinner label="Waiting for the first readings…" />
          ) : (
            <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
              {series.map((s) => {
                const last = s.points.at(-1);
                const charted = charts.includes(s.pid);
                const toggleChart = () =>
                  setCharts((c) => (charted ? c.filter((p) => p !== s.pid) : [...c, s.pid].slice(-MAX_CHARTS)));
                if (view === "gauges") {
                  let lo = Infinity;
                  let hi = -Infinity;
                  for (const p of s.points) {
                    if (p.v < lo) lo = p.v;
                    if (p.v > hi) hi = p.v;
                  }
                  return (
                    <li key={s.pid}>
                      <Gauge
                        pid={s.pid}
                        name={s.name}
                        unit={s.unit}
                        value={last?.v ?? null}
                        seen={lo <= hi ? { lo, hi } : null}
                        pressed={charted}
                        onToggle={toggleChart}
                      />
                    </li>
                  );
                }
                return (
                  <li key={s.pid}>
                    <button
                      type="button"
                      aria-pressed={charted}
                      onClick={toggleChart}
                      className={`w-full rounded-lg border p-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-(--focus) ${
                        charted ? "border-blue-ink bg-raised" : "border-line bg-raised hover:border-faint"
                      }`}
                    >
                      <span className="flex items-center justify-between gap-1 text-xs text-muted">
                        <span className="truncate">{s.name}</span>
                        <span className="shrink-0 font-mono text-[10px] text-faint">
                          {charted ? <span aria-hidden className="font-bold text-blue-ink">✓ </span> : null}
                          {pidLabel(s.pid)}
                        </span>
                      </span>
                      <span className="mt-0.5 block font-mono text-xl font-bold tabular-nums">
                        {last ? formatReading(last.v) : "—"} <span className="text-xs font-normal text-muted">{s.unit}</span>
                      </span>
                      <Sparkline points={s.points} now={now} />
                      <span className="sr-only">{charted ? "Charted. Press to remove from charts." : "Press to chart."}</span>
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
          <p className="text-xs text-faint">
            Tap a reading to add or remove it from the oscilloscope (up to {MAX_CHARTS}). The last {PID_WINDOW_MS / 60_000} minutes are kept in this browser.
          </p>
        </div>
      </Card>

      {chartSeries.length ? (
        <Oscilloscope channels={chartSeries} windowMs={windowMs} now={now} />
      ) : series.length ? (
        <EmptyState title="Nothing on the oscilloscope">Tap a reading above to add it.</EmptyState>
      ) : null}
      {charts.some((pid) => !bySeries.has(pid)) && series.length ? (
        <p className="text-xs text-muted">
          <Badge>Not supported</Badge> {charts.filter((p) => !bySeries.has(p)).map(pidLabel).join(", ")} isn&apos;t reported by this vehicle.
        </p>
      ) : null}
      {recording ? null : replay}
    </div>
  );
}
