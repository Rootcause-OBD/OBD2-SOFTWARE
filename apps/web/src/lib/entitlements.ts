import plansJson from "@obd2/schemas/plan_features.json";
import type { Me, PlanTier, LeaseFeature } from "@/lib/api";
import type { LeaseStatus } from "@/types/edge-protocol";

/** Plans cheapest first, from the one plan table (packages/schemas/plan_features.json). */
export const PLAN_ORDER: PlanTier[] = [...plansJson.tiers]
  .sort((a, b) => a.rank - b.rank)
  .map((t) => t.tier as PlanTier);

/** Phone-app features a plan adds on top of Community (not the desktop-only ones). */
export function appExtras(tier: PlanTier): string[] {
  return plansJson.app_features
    .filter((f) => !f.desktop_only && f.tiers.includes(tier) && !f.tiers.includes("COMMUNITY"))
    .map((f) => f.label);
}

export const TIER_LABEL = Object.fromEntries(plansJson.tiers.map((t) => [t.tier, t.display_name])) as Record<
  PlanTier,
  string
>;

export const FEATURE_INFO: Record<LeaseFeature, { label: string; plan: string; what: string }> = {
  UDS_ACTIVE: {
    label: "Active diagnostics",
    plan: "Pro",
    what: "Clear codes, run service functions and other confirmed actions on the vehicle.",
  },
  CAN_RE_PRO: {
    label: "CAN Studio",
    plan: "Workshop",
    what: "Raw CAN frames, bit-change analysis and DBC files.",
  },
  J2534: {
    label: "J2534 pass-thru",
    plan: "Workshop",
    what: "Use J2534 vendor interfaces (VCIs) through the pass-thru bridge.",
  },
  IMMO_PROGRAM: {
    label: "Key programming",
    plan: "Workshop + IMMO add-on",
    what: "Simulator only; real-vehicle key programming is not available. The workflow needs the technician's own current AASRA VSP accreditation and recorded owner authorisation.",
  },
};

export type FeatureAccess =
  /** The plan includes it and the connected daemon's lease carries it. */
  | "available"
  /** The workshop's plan doesn't include it. */
  | "plan_locked"
  /** The plan includes it but the daemon's lease doesn't yet (install a fresh lease). */
  | "lease_missing"
  /** Plan includes it; no daemon connected to check the lease. */
  | "daemon_needed";

export function planHas(me: Me | null, feature: LeaseFeature): boolean {
  if (!me) return false;
  if (feature === "IMMO_PROGRAM") return me.entitlements.immo_entitled;
  return me.entitlements.features.includes(feature);
}

export function featureAccess(me: Me | null, lease: LeaseStatus | null, feature: LeaseFeature): FeatureAccess {
  if (!planHas(me, feature)) return "plan_locked";
  if (!lease) return "daemon_needed";
  return lease.features.includes(feature) ? "available" : "lease_missing";
}

/**
 * Subscription statuses after which the API accepts a new Checkout (mirrors
 * ENDED_SUBSCRIPTION_STATUSES in services/cloud-api/app/services/billing.py).
 * Any other status is a live subscription: plan changes go through the Stripe
 * portal, and a second Checkout would be refused with 409.
 */
export const ENDED_SUBSCRIPTION_STATUSES = new Set(["none", "canceled", "incomplete_expired", "unpaid"]);

export function hasLiveSubscription(state: { has_stripe_customer: boolean; billing_status: string | null }): boolean {
  return state.has_stripe_customer && !!state.billing_status && !ENDED_SUBSCRIPTION_STATUSES.has(state.billing_status);
}

/**
 * The Workshop trial is for workspaces whose stored plan is Community, that haven't used it,
 * and that have no live subscription (an overdue one still counts: the API refuses a second).
 */
export function canStartTrial(state: {
  trial_used: boolean;
  stored_tier: PlanTier;
  has_stripe_customer: boolean;
  billing_status: string | null;
}): boolean {
  return !state.trial_used && state.stored_tier === "COMMUNITY" && !hasLiveSubscription(state);
}

/** How often the app re-checks the daemon's lease, and the gap between automatic renewals. */
export const LEASE_RECHECK_MS = 5 * 60_000;
export const LEASE_RETRY_MS = 10 * 60_000;
/** Renew a lease once it has less than this left (paid leases last 12 h). */
export const LEASE_RENEW_BEFORE_MS = 6 * 3600_000;

/**
 * Whether the daemon's lease should be replaced from the cloud: it's for a
 * different plan, is missing the IMMO add-on, or ends within six hours. A
 * Community workspace on a Community lease never needs one (nothing paid).
 */
export function leaseNeedsRenewal(
  lease: Pick<LeaseStatus, "lease_tier" | "expires_at" | "features">,
  ent: { tier: PlanTier; immo_entitled: boolean },
  now: number,
): boolean {
  if (ent.tier === "COMMUNITY" && lease.lease_tier === "COMMUNITY") return false;
  const ends = lease.expires_at ? new Date(lease.expires_at).getTime() : null;
  const stale = lease.lease_tier !== ent.tier || (ends !== null && ends - now < LEASE_RENEW_BEFORE_MS);
  const wantsImmo = ent.immo_entitled && !lease.features.includes("IMMO_PROGRAM");
  return stale || wantsImmo;
}
