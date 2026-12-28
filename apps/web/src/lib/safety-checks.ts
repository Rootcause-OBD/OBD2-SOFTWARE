import { SAFETY_POLICY } from "@/lib/edge-protocol";

export interface LiveReadings {
  speedKmh: number | null;
  rpm: number | null;
  batteryV: number | null;
  /** How long ago each reading arrived; null when unknown (no timestamp). */
  speedAgeMs?: number | null;
  rpmAgeMs?: number | null;
  batteryAgeMs?: number | null;
}

/** `reading` names the signal itself ("road speed"), for sentences about a missing reading. */
export type Check = { label: string; reading: string; state: "ok" | "fail" | "unknown"; value: string };

/**
 * One precondition. Like the daemon (Rule 5), it fails closed: a missing
 * reading, a missing sample age, or one older than the policy allows, blocks.
 * Battery uses the same max age as speed/RPM (`max_speed_age_ms`).
 */
function check(
  label: string,
  reading: string,
  value: number | null,
  ageMs: number | null | undefined,
  maxAgeMs: number,
  pass: (v: number) => boolean,
  show: (v: number) => string,
): Check {
  if (value === null) return { label, reading, state: "unknown", value: "no reading" };
  if (ageMs == null) return { label, reading, state: "unknown", value: "no fresh reading" };
  if (ageMs > maxAgeMs) {
    return { label, reading, state: "unknown", value: `stale (${Math.round(ageMs / 1000)} s old)` };
  }
  return { label, reading, state: pass(value) ? "ok" : "fail", value: show(value) };
}

export function liveChecks(tier: "A" | "B", live: LiveReadings): Check[] {
  const req = SAFETY_POLICY.tiers[tier];
  const maxAge = req.max_speed_age_ms;
  const checks: Check[] = [
    check(`Vehicle stationary (${req.max_speed_kmh} km/h)`, "road speed", live.speedKmh, live.speedAgeMs, maxAge,
      (v) => v <= req.max_speed_kmh, (v) => `${v.toFixed(0)} km/h`),
  ];
  if (req.max_rpm !== null) {
    const maxRpm = req.max_rpm;
    checks.push(check("Engine off (0 rpm)", "engine speed", live.rpm, live.rpmAgeMs, maxAge, (v) => v <= maxRpm, (v) => `${v.toFixed(0)} rpm`));
  }
  if (req.min_battery_v !== null) {
    const minV = req.min_battery_v;
    checks.push(check(`Battery at least ${minV} V`, "battery voltage", live.batteryV, live.batteryAgeMs, maxAge,
      (v) => v >= minV, (v) => `${v.toFixed(1)} V`));
  }
  return checks;
}

