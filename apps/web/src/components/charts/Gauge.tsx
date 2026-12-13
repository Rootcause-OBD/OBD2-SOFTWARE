"use client";

import { cx } from "@/components/ui";
import { formatReading } from "@/lib/format";

/**
 * Fixed dial ranges for the common SAE J1979 mode 01 PIDs, so a dial reads like
 * the one in the car (coolant at 90 °C sits in the same place every time).
 * Anything else scales to what it has reported so far.
 */
const PID_RANGE: Record<number, readonly [number, number]> = {
  0x04: [0, 100], // engine load %
  0x05: [-40, 130], // coolant °C
  0x06: [-25, 25], // STFT B1 %
  0x07: [-25, 25], // LTFT B1 %
  0x08: [-25, 25], // STFT B2 %
  0x09: [-25, 25], // LTFT B2 %
  0x0b: [0, 255], // MAP kPa
  0x0c: [0, 8000], // rpm
  0x0d: [0, 240], // speed km/h
  0x0e: [-20, 60], // timing advance °
  0x0f: [-40, 80], // intake air °C
  0x10: [0, 250], // MAF g/s
  0x11: [0, 100], // throttle %
  0x2f: [0, 100], // fuel level %
  0x42: [0, 16], // module voltage V
  0x46: [-40, 60], // ambient °C
  0x5c: [-40, 160], // oil °C
};

/** Fraction of the scale past which a dial turns amber: high coolant, rpm and trims both ways. */
const WARN_AT: Record<number, (v: number) => boolean> = {
  0x05: (v) => v >= 110,
  0x06: (v) => Math.abs(v) >= 15,
  0x07: (v) => Math.abs(v) >= 15,
  0x08: (v) => Math.abs(v) >= 15,
  0x09: (v) => Math.abs(v) >= 15,
  0x0c: (v) => v >= 6500,
  0x42: (v) => v < 12 || v > 15,
  0x5c: (v) => v >= 130,
};

export function gaugeRange(pid: number, seen: { lo: number; hi: number } | null): [number, number] {
  const fixed = PID_RANGE[pid];
  if (fixed) return [Math.min(fixed[0], seen?.lo ?? fixed[0]), Math.max(fixed[1], seen?.hi ?? fixed[1])];
  if (!seen) return [0, 1];
  if (seen.hi - seen.lo < 1e-6) return [Math.min(0, seen.lo), Math.max(1, seen.hi * 1.25)];
  const pad = (seen.hi - seen.lo) * 0.1;
  return [seen.lo - pad, seen.hi + pad];
}

const SWEEP = 240; // degrees of arc
const R = 42;
const CX = 50;
const CY = 50;

function point(deg: number): [number, number] {
  // 0° is the left end of the dial; the arc runs clockwise over the top.
  const a = ((deg - SWEEP / 2 - 90) * Math.PI) / 180;
  return [CX + R * Math.cos(a), CY + R * Math.sin(a)];
}

function arc(from: number, to: number): string {
  const [x0, y0] = point(from);
  const [x1, y1] = point(to);
  const large = to - from > 180 ? 1 : 0;
  return `M${x0.toFixed(2)},${y0.toFixed(2)} A${R},${R} 0 ${large} 1 ${x1.toFixed(2)},${y1.toFixed(2)}`;
}

/**
 * A round dial for one reading (the "dash" view). Pass `onToggle` to make it a
 * button, as the reading tiles are; `pressed` marks it as charted.
 */
export function Gauge({
  pid,
  name,
  unit,
  value,
  seen,
  pressed,
  onToggle,
}: {
  pid: number;
  name: string;
  unit: string;
  value: number | null;
  /** Lowest and highest value seen, for PIDs with no fixed scale. */
  seen: { lo: number; hi: number } | null;
  pressed?: boolean;
  onToggle?: () => void;
}) {
  const [lo, hi] = gaugeRange(pid, seen);
  const frac = value === null ? 0 : Math.min(1, Math.max(0, (value - lo) / (hi - lo)));
  const warn = value !== null && (WARN_AT[pid]?.(value) ?? false);
  const reading = value === null ? "—" : formatReading(value);
  const body = (
    <>
      <svg viewBox="0 0 100 86" className="mx-auto block w-full max-w-[160px]" aria-hidden>
        <path d={arc(0, SWEEP)} fill="none" className="stroke-line" strokeWidth={8} strokeLinecap="round" />
        {value !== null && frac > 0.005 ? (
          <path
            d={arc(0, frac * SWEEP)}
            fill="none"
            className={warn ? "stroke-warn" : "stroke-blue-ink"}
            strokeWidth={8}
            strokeLinecap="round"
          />
        ) : null}
        <text x={CX} y={CY + 4} textAnchor="middle" className="fill-text font-mono text-[17px] font-bold tabular-nums">
          {reading}
        </text>
        <text x={CX} y={CY + 17} textAnchor="middle" className="fill-muted text-[9px]">
          {unit}
        </text>
        <text x={14} y={84} textAnchor="middle" className="fill-faint font-mono text-[7px]">
          {formatReading(Math.round(lo))}
        </text>
        <text x={86} y={84} textAnchor="middle" className="fill-faint font-mono text-[7px]">
          {formatReading(Math.round(hi))}
        </text>
      </svg>
      <span className="mt-1 block truncate text-center text-xs text-muted">{name}</span>
    </>
  );
  const meter = {
    role: "meter",
    "aria-label": name,
    "aria-valuemin": lo,
    "aria-valuemax": hi,
    "aria-valuenow": value ?? undefined,
    "aria-valuetext": value === null ? "no reading" : `${reading} ${unit}`,
  } as const;
  const frame = cx(
    "block w-full rounded-lg border bg-raised p-2 text-left",
    warn ? "border-warn" : pressed ? "border-accent" : "border-line",
  );
  if (!onToggle) {
    return (
      <div className={frame} {...meter}>
        {body}
      </div>
    );
  }
  return (
    <button
      type="button"
      aria-pressed={pressed}
      onClick={onToggle}
      className={cx(frame, "transition-colors hover:border-faint focus-visible:outline-2 focus-visible:outline-accent")}
    >
      <span className="block" {...meter}>
        {body}
      </span>
      <span className="sr-only">{pressed ? "Charted. Press to remove from charts." : "Press to chart."}</span>
    </button>
  );
}
