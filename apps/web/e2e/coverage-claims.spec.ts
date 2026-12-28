import { expect, test, useStandIns } from "./fixtures";

test("wiring library, vehicle candidates, and official recalls are labelled separately", async ({ page, context }) => {
  await useStandIns(context);
  await page.goto("/knowledge");
  await expect(page.getByText("Vehicle reference profiles", { exact: true })).toBeVisible();
  await expect(page.getByText("Catalogue hints, not confirmed scan coverage or factory wiring.")).toBeVisible();
  await expect(page.getByText(/Copilot does not read these uploads yet/)).toBeVisible();
  const recalls = page.getByRole("link", { name: "Search the Australian Vehicle Recalls register" });
  await expect(recalls).toHaveAttribute("href", "https://www.vehiclerecalls.gov.au/recalls/browse-all-recalls");
});

test("a job with a VIN but no named profile can use generic OBD-II", async ({ page, context }) => {
  await useStandIns(context);
  await page.route("**/api/v1/vehicles/decode", (route) => route.fulfill({
    json: { matched: false, profile: "generic_obd2_uds" },
  }));
  let created: Record<string, unknown> | undefined;
  await page.route("**/api/v1/jobs", (route) => {
    if (route.request().method() !== "POST") return route.fallback();
    created = route.request().postDataJSON();
    return route.fulfill({ json: { id: "j1" } });
  });
  await page.goto("/jobs/new");
  await page.getByRole("button", { name: "No device? Enter the details by hand" }).click();
  await page.getByLabel("VIN").fill("ZZZ12345678901234");
  await expect(page.getByText("Not in the platform library; standard OBD-II applies.")).toBeVisible();
  await page.getByRole("button", { name: "Start job", exact: true }).click();
  await expect.poll(() => created?.vehicle_profile).toBe("generic_obd2_uds");
});
