import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import {
  ENDED_SUBSCRIPTION_STATUSES,
  PLAN_ORDER,
  TIER_LABEL,
  appExtras,
  canStartTrial,
  featureAccess,
  hasLiveSubscription,
  leaseNeedsRenewal,
  planHas,
} from "@/lib/entitlements";
import type { Me, PlanTier } from "@/lib/api";

const me = (features: string[], immo = false) =>
  ({ entitlements: { features, immo_entitled: immo } }) as unknown as Me;
const lease = (features: string[]) => ({ type: "LeaseStatus", request_id: "r", lease_tier: "PRO", features, expires_at: null, immo_expires_at: null, cloud_keys_pinned: true }) as never;

describe("featureAccess", () => {
  it("locks features the plan doesn't include", () => {
    expect(featureAccess(me([]), lease(["UDS_ACTIVE"]), "UDS_ACTIVE")).toBe("plan_locked");
  });
  it("needs a daemon to check the lease, and a lease that carries the feature", () => {
    expect(featureAccess(me(["UDS_ACTIVE"]), null, "UDS_ACTIVE")).toBe("daemon_needed");
    expect(featureAccess(me(["UDS_ACTIVE"]), lease([]), "UDS_ACTIVE")).toBe("lease_missing");
    expect(featureAccess(me(["UDS_ACTIVE"]), lease(["UDS_ACTIVE"]), "UDS_ACTIVE")).toBe("available");
  });
  it("treats key programming as the IMMO add-on", () => {
    expect(planHas(me(["UDS_ACTIVE"], true), "IMMO_PROGRAM")).toBe(true);
    expect(planHas(me(["UDS_ACTIVE"], false), "IMMO_PROGRAM")).toBe(false);
    expect(planHas(null, "UDS_ACTIVE")).toBe(false);
  });
});

describe("plan table", () => {
  it("lists plans cheapest first, Mobile between Community and Pro", () => {
    expect(PLAN_ORDER).toEqual(["COMMUNITY", "MOBILE", "PRO", "WORKSHOP", "FLEET"]);
    expect(TIER_LABEL.MOBILE).toBe("Mobile");
    expect(TIER_LABEL.WORKSHOP).toBe("Workshop");
  });
  it("shows recording as a paid app extra and nothing extra for Community", () => {
    expect(appExtras("COMMUNITY")).toEqual([]);
    expect(appExtras("MOBILE")).toEqual(["Live data recording and CSV export"]);
    expect(appExtras("FLEET")).toContain("Live data recording and CSV export");
  });
});

describe("billing actions", () => {
  const state = (has_stripe_customer: boolean, billing_status: string | null) => ({ has_stripe_customer, billing_status });

  it("sends live subscriptions to the portal and ended ones to a fresh Checkout", () => {
    expect(hasLiveSubscription(state(true, "active"))).toBe(true);
    expect(hasLiveSubscription(state(true, "trialing"))).toBe(true);
    expect(hasLiveSubscription(state(true, "past_due"))).toBe(true);
    // The first payment can still be made for 23 hours: a second Checkout could charge twice.
    expect(hasLiveSubscription(state(true, "incomplete"))).toBe(true);
    // Cancelled or unpaid: the portal can't restart it, and the API accepts a new Checkout.
    for (const s of ["canceled", "unpaid", "incomplete_expired", "none", null]) {
      expect(hasLiveSubscription(state(true, s))).toBe(false);
    }
    expect(hasLiveSubscription(state(false, "active"))).toBe(false);
  });

  it("matches the API's list of ended subscription statuses", () => {
    const src = readFileSync(resolve(__dirname, "../../../services/cloud-api/app/services/billing.py"), "utf8");
    const m = src.match(/ENDED_SUBSCRIPTION_STATUSES = frozenset\(\s*\{([^}]*)\}\s*\)/);
    expect(m).not.toBeNull();
    const api = [...m![1].matchAll(/"([a-z_]+)"/g)].map((x) => x[1]).sort();
    expect([...ENDED_SUBSCRIPTION_STATUSES].sort()).toEqual(api);
  });

  it("offers the trial on a stored Community plan only", () => {
    const trial = (trial_used: boolean, stored_tier: PlanTier, billing_status: string | null = null) =>
      canStartTrial({ trial_used, stored_tier, has_stripe_customer: billing_status !== null, billing_status });
    expect(trial(false, "COMMUNITY")).toBe(true);
    expect(trial(false, "COMMUNITY", "canceled")).toBe(true);
    expect(trial(true, "COMMUNITY")).toBe(false);
    // Past due and running as Community is still a paid subscription: the API refuses a trial.
    expect(trial(false, "PRO")).toBe(false);
    expect(trial(false, "COMMUNITY", "past_due")).toBe(false);
  });
});

describe("leaseNeedsRenewal", () => {
  const H = 3600_000;
  const now = Date.parse("2026-11-29T00:00:00Z");
  const l = (lease_tier: string, hoursLeft: number | null, features: string[] = []) => ({
    lease_tier: lease_tier as never,
    expires_at: hoursLeft === null ? null : new Date(now + hoursLeft * H).toISOString(),
    features: features as never,
  });
  const ws = { tier: "WORKSHOP" as const, immo_entitled: false };

  it("renews a paid lease in its last six hours, not before", () => {
    expect(leaseNeedsRenewal(l("WORKSHOP", 11), ws, now)).toBe(false);
    expect(leaseNeedsRenewal(l("WORKSHOP", 5.9), ws, now)).toBe(true);
    // The same lease, checked again later in the day (the PC stayed on).
    expect(leaseNeedsRenewal(l("WORKSHOP", 11), ws, now + 6 * H)).toBe(true);
    expect(leaseNeedsRenewal(l("WORKSHOP", -1), ws, now)).toBe(true);
  });
  it("replaces a lease for another plan, or one missing the IMMO add-on", () => {
    expect(leaseNeedsRenewal(l("COMMUNITY", 70), ws, now)).toBe(true);
    expect(leaseNeedsRenewal(l("WORKSHOP", 11), { ...ws, immo_entitled: true }, now)).toBe(true);
    expect(leaseNeedsRenewal(l("WORKSHOP", 11, ["IMMO_PROGRAM"]), { ...ws, immo_entitled: true }, now)).toBe(false);
  });
  it("leaves Community alone", () => {
    expect(leaseNeedsRenewal(l("COMMUNITY", 1), { tier: "COMMUNITY", immo_entitled: false }, now)).toBe(false);
  });
});
