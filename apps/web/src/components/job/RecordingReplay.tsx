"use client";

import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Gauge } from "@/components/charts/Gauge";
import { Oscilloscope } from "@/components/charts/Oscilloscope";
import { Banner, Button, Card, Select, Spinner } from "@/components/ui";
import type { PidPoint, PidSeries } from "@/context/edge";
import { api } from "@/lib/api";
import { formatDateTime, formatNumber, formatReading } from "@/lib/format";

interface TelemetryPage {
  pids: { pid: number; name: string; unit: string }[];
  /** [time_ms, pid, value], oldest first. */
  samples: [number, number, number][];
  truncated: boolean;
}

/** At most this many pages (20k readings each) are loaded into the browser. */
const MAX_PAGES = 10;
const MAX_CHARTS = 8;
const SPEEDS = [1, 4, 16, 60];
const WINDOWS = [
  { ms: 30_000, label: "30 s" },
  { ms: 60_000, label: "1 min" },
  { ms: 300_000, label: "5 min" },
];
const TICK_MS = 100;

export type ReadingsView = "tiles" | "gauges";

function pidLabel(pid: number) {
  return `0x${pid.toString(16).toUpperCase().padStart(2, "0")}`;
}

function clockLabel(ms: number) {
  const s = Math.max(0, Math.floor(ms / 1000));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  const ss = String(s % 60).padStart(2, "0");
  return h ? `${h}:${String(m).padStart(2, "0")}:${ss}` : `${m}:${ss}`;
}

/** Index of the last point at or before `t`, or -1. */
function lastAtOrBefore(points: PidPoint[], t: number): number {
  let lo = 0;
  let hi = points.length - 1;
  let found = -1;
  while (lo <= hi) {
    const mid = (lo + hi) >> 1;
    if (points[mid].t <= t) {
      found = mid;
      lo = mid + 1;
    } else hi = mid - 1;
  }
  return found;
}

function csvCell(v: string) {
  return /[",\n]/.test(v) ? `"${v.replace(/"/g, '""')}"` : v;
}

export function toCsv(series: PidSeries[]): string {
  const rows: [number, PidSeries, number][] = [];
  for (const s of series) for (const p of s.points) rows.push([p.t, s, p.v]);
  rows.sort((a, b) => a[0] - b[0] || a[1].pid - b[1].pid);
  const lines = ["time,pid,name,value,unit"];
  for (const [t, s, v] of rows) {
    lines.push([new Date(t).toISOString(), pidLabel(s.pid), csvCell(s.name), String(v), csvCell(s.unit)].join(","));
  }
  return lines.join("\n") + "\n";
}

/**
 * Live data saved to the job, played back like a recording: play, pause, scrub,
 * speed up, and download as CSV. Works with no vehicle connected.
 */
export function RecordingReplay({
  jobId,
  token,
  refreshKey,
  view,
}: {
  jobId: string;
  token: string | null;
  /** Change it to load again (e.g. after a recording stops). */
  refreshKey: number;
  view: ReadingsView;
}) {
  const [series, setSeries] = useState<PidSeries[] | null>(null);
  const [partial, setPartial] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [pos, setPos] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [speed, setSpeed] = useState(4);
  const [windowMs, setWindowMs] = useState(60_000);
  const [charts, setCharts] = useState<number[] | null>(null);
  const last = useRef(0);

  useEffect(() => {
    if (!token) return;
    const ctl = new AbortController();
    (async () => {
      try {
        const byPid = new Map<number, PidSeries>();
        let after: string | null = null;
        let more = false;
        for (let page = 0; page < MAX_PAGES; page++) {
          const q: string = after ? `?after=${encodeURIComponent(after)}` : "";
          const res: TelemetryPage = await api<TelemetryPage>(`/api/v1/jobs/${jobId}/telemetry${q}`, { token, signal: ctl.signal });
          for (const p of res.pids) if (!byPid.has(p.pid)) byPid.set(p.pid, { ...p, points: [] });
          for (const [t, pid, v] of res.samples) byPid.get(pid)?.points.push({ t, v });
          more = res.truncated;
          if (!more || !res.samples.length) break;
          after = new Date(res.samples[res.samples.length - 1][0]).toISOString();
        }
        const all = [...byPid.values()].filter((s) => s.points.length).sort((a, b) => a.pid - b.pid);
        setSeries(all);
        setPartial(more);
        setError(null);
        setPos(0);
        setPlaying(false);
      } catch (e) {
        if ((e as Error).name === "AbortError") return;
        setError(e instanceof Error ? e.message : "Couldn't load the recording.");
      }
    })();
    return () => ctl.abort();
  }, [jobId, token, refreshKey]);

  const [start, end] = useMemo(() => {
    if (!series?.length) return [0, 0];
    let lo = Infinity;
    let hi = -Infinity;
    for (const s of series) {
      lo = Math.min(lo, s.points[0].t);
      hi = Math.max(hi, s.points[s.points.length - 1].t);
    }
    return [lo, hi];
  }, [series]);
  const duration = end - start;
  const playhead = start + pos;

  useEffect(() => {
    if (!playing) return;
    last.current = performance.now();
    const t = setInterval(() => {
      const nowT = performance.now();
      const dt = (nowT - last.current) * speed;
      last.current = nowT;
      setPos((p) => Math.min(duration, p + dt));
    }, TICK_MS);
    return () => clearInterval(t);
  }, [playing, speed, duration]);

  useEffect(() => {
    if (playing && pos >= duration) setPlaying(false);
  }, [playing, pos, duration]);

  const seen = useMemo(
    () =>
      new Map(
        (series ?? []).map((s) => {
          let lo = Infinity;
          let hi = -Infinity;
          for (const p of s.points) {
            if (p.v < lo) lo = p.v;
            if (p.v > hi) hi = p.v;
          }
          return [s.pid, { lo, hi }];
        }),
      ),
    [series],
  );

  const download = useCallback(() => {
    if (!series) return;
    const blob = new Blob([toCsv(series)], { type: "text/csv" });
    const url = URL.createObjectURL(blob);
    const a = document.createElement("a");
    a.href = url;
    a.download = `job-${jobId.slice(0, 8)}-live-data.csv`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    URL.revokeObjectURL(url);
  }, [series, jobId]);

  if (error) return <Banner tone="warn" title="Couldn't load the recorded live data">{error}</Banner>;
  if (series === null) return token ? <Spinner label="Loading recorded live data…" /> : null;
  if (!series.length) return null;

  const total = series.reduce((n, s) => n + s.points.length, 0);
  const shownCharts = charts ?? series.slice(0, MAX_CHARTS).map((s) => s.pid);
  // Up to the playhead only, so the scope's right edge and its values are "now" in the recording.
  const upTo = series.map((s) => {
    const i = lastAtOrBefore(s.points, playhead);
    return { ...s, points: i < 0 ? [] : s.points.slice(0, i + 1) };
  });
  const chartSeries = upTo.filter((s) => shownCharts.includes(s.pid));
  const toggle = (pid: number) =>
    setCharts(() => (shownCharts.includes(pid) ? shownCharts.filter((p) => p !== pid) : [...shownCharts, pid].slice(-MAX_CHARTS)));

  return (
    <div className="space-y-3" data-testid="replay">
      <Card
        title="Recorded live data"
        subtitle={`${formatNumber(total)} readings of ${series.length} PID${series.length === 1 ? "" : "s"} · ${clockLabel(duration)} · from ${formatDateTime(start)}`}
        actions={
          <Button size="sm" variant="ghost" onClick={download}>
            Download CSV
          </Button>
        }
      >
        <div className="space-y-3">
          {partial ? (
            <Banner tone="info">This recording is long: the first {formatNumber(total)} readings are loaded.</Banner>
          ) : null}
          <div className="flex flex-wrap items-center gap-2">
            <Button
              size="sm"
              variant="blue"
              onClick={() => {
                if (!playing && pos >= duration) setPos(0);
                setPlaying(!playing);
              }}
            >
              {playing ? "Pause" : pos > 0 && pos < duration ? "Resume" : "Play"}
            </Button>
            <Select
              label="Speed"
              hideLabel
              value={String(speed)}
              onChange={(e) => setSpeed(Number(e.target.value))}
              options={SPEEDS.map((s) => ({ value: String(s), label: `${s}× speed` }))}
            />
            <Select
              label="Window"
              hideLabel
              value={String(windowMs)}
              onChange={(e) => setWindowMs(Number(e.target.value))}
              options={WINDOWS.map((w) => ({ value: String(w.ms), label: w.label }))}
            />
            <span className="ml-auto font-mono text-sm tabular-nums text-muted" aria-live="off">
              {clockLabel(pos)} / {clockLabel(duration)}
            </span>
          </div>
          <input
            type="range"
            min={0}
            max={Math.max(1, duration)}
            step={100}
            value={Math.min(pos, duration)}
            onChange={(e) => {
              setPos(Number(e.target.value));
            }}
            aria-label="Position in the recording"
            aria-valuetext={`${clockLabel(pos)} of ${clockLabel(duration)}`}
            className="h-11 w-full accent-[var(--accent)]"
          />
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
            {upTo.map((s) => {
              const lastPoint = s.points.at(-1) ?? null;
              const charted = shownCharts.includes(s.pid);
              return (
                <li key={s.pid}>
                  {view === "gauges" ? (
                    <Gauge
                      pid={s.pid}
                      name={s.name}
                      unit={s.unit}
                      value={lastPoint?.v ?? null}
                      seen={seen.get(s.pid) ?? null}
                      pressed={charted}
                      onToggle={() => toggle(s.pid)}
                    />
                  ) : (
                    <button
                      type="button"
                      aria-pressed={charted}
                      onClick={() => toggle(s.pid)}
                      className={`w-full rounded-lg border p-2.5 text-left transition-colors focus-visible:outline-2 focus-visible:outline-accent ${
                        charted ? "border-accent bg-raised" : "border-line bg-raised hover:border-faint"
                      }`}
                    >
                      <span className="flex items-center justify-between gap-1 text-xs text-muted">
                        <span className="truncate">{s.name}</span>
                        <span className="font-mono text-[10px] text-faint">{pidLabel(s.pid)}</span>
                      </span>
                      <span className="mt-0.5 block font-mono text-xl font-bold tabular-nums">
                        {lastPoint ? formatReading(lastPoint.v) : "—"} <span className="text-xs font-normal text-muted">{s.unit}</span>
                      </span>
                      <span className="sr-only">{charted ? "Charted. Press to remove from charts." : "Press to chart."}</span>
                    </button>
                  )}
                </li>
              );
            })}
          </ul>
        </div>
      </Card>
      {chartSeries.length ? <Oscilloscope channels={chartSeries} windowMs={windowMs} now={playhead} /> : null}
    </div>
  );
}
