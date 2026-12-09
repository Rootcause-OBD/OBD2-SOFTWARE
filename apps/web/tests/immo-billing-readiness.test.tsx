// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, expect, it, vi } from "vitest";
import BillingPage from "../src/app/(app)/workshop/billing/page";

const mocks = vi.hoisted(() => ({ api: vi.fn(), refresh: vi.fn() }));
vi.mock("next/navigation", () => ({ useSearchParams: () => new URLSearchParams() }));
vi.mock("@/context/auth", () => ({ useAuth: () => ({ token: "fixture", refresh: mocks.refresh }) }));
vi.mock("@/lib/native", () => ({ useNativeApp: () => false }));
vi.mock("@/lib/api", async (original) => ({
  ...await original<typeof import("@/lib/api")>(),
  api: mocks.api,
}));

afterEach(() => {
  cleanup();
  vi.clearAllMocks();
});

it("does not offer the simulator add-on even if a stale catalog lists a price", async () => {
  mocks.api.mockImplementation(async (path: string) => {
    if (path !== "/api/v1/billing") throw new Error("Fixture never starts a checkout");
    return {
      tier: "COMMUNITY",
      stored_tier: "COMMUNITY",
      role: "OWNER",
      immo_entitled: true,
      features: [],
      seats: 1,
      sites: 1,
      quota_timezone: "Australia/Adelaide",
      billing_status: null,
      ai_diagnoses_used: 0,
      ai_diagnoses: 5,
      schematic_pages_used: 0,
      schematic_pages: 0,
      has_stripe_customer: false,
      trial_used: true,
      trial_tier: "WORKSHOP",
      immo_addon: {
        monthly_price_aud: 49,
        annual_price_aud: 490,
        eligible_tiers: ["WORKSHOP"],
        description: "Old offer",
      },
      tiers: [{
        tier: "WORKSHOP",
        display_name: "Workshop",
        monthly_price_aud: 99,
        annual_price_aud: 990,
        seats: 5,
        sites: 1,
        ai_diagnoses: 400,
        schematic_pages: 100,
        features: [],
        immo_addon_available: true,
      }],
    };
  });

  render(<BillingPage />);
  const upgrade = await screen.findByRole("button", { name: "Upgrade to Workshop" });
  expect(screen.getByText(/not available to buy/i)).toBeTruthy();
  expect(screen.getByText("IMMO on account · service unavailable")).toBeTruthy();
  expect(screen.queryByRole("checkbox", { name: /key programming/i })).toBeNull();
  fireEvent.click(upgrade);
  await waitFor(() =>
    expect(mocks.api).toHaveBeenCalledWith(
      "/api/v1/billing/checkout-session",
      expect.objectContaining({ body: expect.objectContaining({ tier: "WORKSHOP", immo_addon: false }) }),
    ),
  );
});
