// A-DES-4: copilot cards show evidence and a confidence band, never a raw percentage.
import { expect, job, test, useStandIns } from "./fixtures";

test("copilot causes cite evidence with a confidence band", async ({ page, context }) => {
  await useStandIns(context);
  await page.goto("/jobs/j1/copilot");
  await expect(page.getByText("Failed crankcase ventilation valve")).toBeVisible();
  await expect(page.getByText(/HIGH confidence/)).toBeVisible();
  await expect(page.getByText(/MEDIUM confidence/)).toBeVisible();
  await expect(page.getByText(/node:ccv/).first()).toBeVisible();
  // Case IDs are shortened to 8 characters in the evidence line.
  await expect(page.getByText(/case case-001/).first()).toBeVisible();
  const causes = page.locator("main").filter({ hasText: "Root cause analysis" }).first();
  await expect(causes).not.toContainText(/\d+\s?%/);
});

test("a no-code rescan preserves and labels the previous diagnosis across job views", async ({ page, context }) => {
  await useStandIns(context);
  const rescanned = { ...job, dtcs: [] };
  await context.route("**/api/v1/jobs/j1", (route) => route.fulfill({ json: rescanned }));
  await context.route("**/api/v1/jobs/j1/report", (route) => route.fulfill({ json: {
    job: rescanned, workshop: { name: "Example Motors" }, technician: { display_name: "Sam Tech" },
    telemetry: { samples: 0, pids: [] }, actions: [], generated_at: new Date().toISOString(),
  } }));

  await page.goto("/jobs/j1");
  await expect(page.getByText(/Review it as a previous result/)).toBeVisible();
  await expect(page.getByText("Failed crankcase ventilation valve")).toBeVisible();

  await page.goto("/jobs/j1/copilot");
  await expect(page.getByText(/Review it as a previous result/)).toBeVisible();
  await expect(page.getByText("No codes to diagnose")).toBeVisible();
  await expect(page.getByText(/does not establish that the vehicle is fault-free/)).toBeVisible();
  await expect(page.getByRole("button", { name: "Run again", exact: true })).toBeDisabled();

  await page.goto("/report/j1");
  await expect(page.getByText(/Review it as a previous result/)).toBeVisible();
  await expect(page.getByText(/Failed crankcase ventilation valve/)).toBeVisible();
});
