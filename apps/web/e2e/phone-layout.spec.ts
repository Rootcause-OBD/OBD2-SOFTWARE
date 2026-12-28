// The Android app shows these same pages on a phone. Nothing may be wider than
// the screen: a card pushed wider by a table hid the job's Scan and Clear codes
// buttons off to the right, and a wide top bar pushed the safety dialog off screen.
import { connectDemoCar, expect, job, test, useStandIns } from "./fixtures";

// isMobile: like the app's web view, anything too wide widens the whole page
// (and with it full-screen dialogs such as the hold-to-confirm).
test.use({ viewport: { width: 412, height: 915 }, isMobile: true });

for (const path of ["/home", "/jobs/j1", "/jobs/j1/modules", "/devices"]) {
  test(`${path} fits a phone screen`, async ({ page, context }) => {
    await useStandIns(context);
    await connectDemoCar(page);
    await page.goto(path);
    await expect(page.locator("main h1").first()).toBeVisible();
    const tooWide = await page.evaluate(() =>
      [...document.querySelectorAll("main section")]
        .map((s) => ({ title: s.querySelector("h2")?.textContent ?? "?", right: s.getBoundingClientRect().right }))
        .filter((s) => s.right > window.innerWidth + 1),
    );
    expect(tooWide).toEqual([]);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(412);
  });
}

test("the job's scan and clear buttons are on screen on a phone", async ({ page, context }) => {
  await useStandIns(context);
  await connectDemoCar(page);
  await page.goto("/jobs/j1/scan");
  for (const name of [/scan all modules|scan again/i, /clear codes/i]) {
    const box = await page.getByRole("button", { name }).first().boundingBox();
    expect(box && box.x + box.width).toBeLessThanOrEqual(412);
  }
});

test("the phone menu covers the screen and shows what the top bar hides", async ({ page, context }) => {
  await useStandIns(context);
  await connectDemoCar(page);
  await page.goto("/jobs/j1");
  await page.getByRole("button", { name: "Open menu" }).click();
  const menu = page.getByRole("dialog", { name: "Menu" });
  // Rendered inside the blurred sticky header, the drawer was clipped to the
  // header's height and the links drew over the page.
  const box = await menu.boundingBox();
  expect(box?.height).toBe(915);
  for (const name of [/Jobs/, /Vehicles/, /plan.*AI \d+\/\d+/i, /Lease:/]) {
    await expect(menu.getByRole("link", { name })).toBeVisible();
  }
});

test("on a small phone the top bar fits and the DEMO badge doesn't cover the safety badge", async ({ page, context }) => {
  await page.setViewportSize({ width: 360, height: 740 });
  await useStandIns(context);
  await connectDemoCar(page);
  await page.goto("/jobs/j1");
  await expect(page.getByRole("status", { name: /Safety mode/ })).toBeVisible();
  const demo = await page.locator("header").getByText("DEMO", { exact: true }).first().boundingBox();
  const safety = await page.getByRole("status", { name: /Safety mode/ }).boundingBox();
  expect(demo && safety && demo.x + demo.width).toBeLessThanOrEqual(safety!.x);
  expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(360);
});

test("the menu opens as a full-height panel over the page", async ({ page, context }) => {
  await useStandIns(context);
  await page.goto("/jobs/j1");
  await page.getByRole("button", { name: "Open menu" }).click();
  const menu = page.getByRole("dialog", { name: "Menu" });
  expect((await menu.boundingBox())?.height).toBe(915);
  const panel = await menu.getByRole("navigation", { name: "Main" }).locator("..").boundingBox();
  expect(panel?.height).toBe(915);
  // A tap outside closes it; the panel is 288 px wide.
  await page.mouse.click(380, 600);
  await expect(menu).toBeHidden();
});

for (const width of [360, 412]) {
  test(`the top bar fits a ${width} px phone and says the safety mode`, async ({ page, context }) => {
    await page.setViewportSize({ width, height: 800 });
    await useStandIns(context);
    await connectDemoCar(page);
    const bar = page.getByRole("banner");
    await expect(bar.getByText("Read-only", { exact: true })).toBeVisible();
    const account = await bar.getByRole("button", { name: /^Account/ }).boundingBox();
    expect(account && account.x + account.width).toBeLessThanOrEqual(width);
    expect(await page.evaluate(() => document.documentElement.scrollWidth)).toBeLessThanOrEqual(width);
  });
}

test("the open job tab is on screen", async ({ page, context }) => {
  await useStandIns(context);
  await page.goto("/jobs/j1/closeout");
  await expect(page.getByRole("link", { name: "Close out", exact: true })).toBeInViewport({ ratio: 1 });
});

test("cleared codes say so without scrolling sideways", async ({ page, context }) => {
  await useStandIns(context);
  const cleared = { ...job, dtcs: [{ ...job.dtcs[0], status: "cleared" }] };
  await context.route(/\/api\/v1\/jobs\/j1$/, (r) => r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify(cleared) }));
  await page.goto("/jobs/j1/scan");
  const badge = page.locator("table").getByText(/^.?cleared$/).filter({ visible: true });
  await expect(badge).toHaveCount(1);
  const box = await badge.boundingBox();
  expect(box && box.x + box.width).toBeLessThanOrEqual(412);
  await expect(page.getByText(/^Before clearing: /)).toBeVisible();
});

test("the close-out write-up survives a tab switch, and closing asks first", async ({ page, context }) => {
  await useStandIns(context);
  await page.goto("/jobs/j1/closeout");
  await expect(page.getByLabel(/What you found/)).toHaveValue("");
  await page.getByLabel(/What you found/).fill("Split intake boot");
  await page.getByLabel(/Repair carried out/).fill("Replaced the boot");
  await page.getByRole("link", { name: "Overview", exact: true }).click();
  await expect(page.getByRole("heading", { name: "Codes on this job" })).toBeVisible();
  await page.getByRole("link", { name: "Close out", exact: true }).click();
  await expect(page.getByLabel(/Repair carried out/)).toHaveValue("Replaced the boot");
  await expect(page.getByLabel(/What you found/)).toHaveValue("Split intake boot");

  let closes = 0;
  page.on("request", (r) => { if (r.url().endsWith("/jobs/j1/close")) closes += 1; });
  await page.getByRole("button", { name: "Close job" }).click();
  await expect(page.getByText("Close this job for good?")).toBeVisible();
  expect(closes).toBe(0);
  await page.getByRole("button", { name: "Yes, close it" }).click();
  await expect.poll(() => closes).toBe(1);
});

test("starting a job with a car connected puts the vehicle form on the first screen", async ({ page, context }) => {
  await useStandIns(context);
  await connectDemoCar(page);
  await page.getByRole("button", { name: "Open menu" }).click();
  await page.getByRole("dialog", { name: "Menu" }).getByRole("link", { name: "Jobs", exact: true }).click();
  await page.getByRole("link", { name: "Start a job" }).first().click();
  await expect(page.getByRole("heading", { name: "2. Vehicle and customer" })).toBeInViewport();
});

test("a confirmed clear is still ticked after a reload, until a code comes back", async ({ page, context }) => {
  await useStandIns(context);
  let status = "cleared";
  await context.route(/\/api\/v1\/jobs\/j1$/, (r) =>
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ...job, dtcs: [{ ...job.dtcs[0], status }] }) }),
  );
  const box = page.getByRole("checkbox", { name: /Codes were cleared/ });
  // Codes missing from a later scan aren't proof that someone cleared them.
  await page.goto("/jobs/j1/closeout");
  await expect(box).not.toBeChecked();
  await page.evaluate(() => sessionStorage.setItem("rootcause.cleared.j1", "1"));
  await page.reload();
  await expect(box).toBeChecked();
  status = "confirmed";
  await page.reload();
  await expect(page.getByText("Codes cleared and rescanned")).toBeVisible();
  await expect(box).not.toBeChecked();
});

test("a scan that reads a code ends an earlier confirmed clear for good", async ({ page, context }) => {
  await useStandIns(context);
  await connectDemoCar(page);
  await page.goto("/jobs/j1/scan");
  const flag = () => page.evaluate(() => sessionStorage.getItem("rootcause.cleared.j1"));
  await page.evaluate(() => sessionStorage.setItem("rootcause.cleared.j1", "1"));
  await page.getByRole("button", { name: /scan all modules|scan again/i }).first().click();
  await expect(page.getByText(/^Scanned .* answered$/)).toBeVisible({ timeout: 30_000 });
  await expect.poll(flag).toBeNull();
});

test("another scan can't start until the last one is saved", async ({ page, context }) => {
  await useStandIns(context);
  let save = () => {};
  const held = new Promise<void>((done) => (save = done));
  await context.route(/\/api\/v1\/jobs\/j1$/, async (r) => {
    if (r.request().method() === "PATCH") await held;
    await r.fallback();
  });
  await connectDemoCar(page);
  await page.goto("/jobs/j1/scan");
  const saving = page.waitForRequest((r) => r.method() === "PATCH" && r.url().endsWith("/jobs/j1"));
  const scan = page.getByRole("button", { name: /scan all modules|scan again/i }).first();
  await scan.click();
  await saving;
  await expect(page.getByText(/^Scanned .* answered$/)).toBeVisible();
  await expect(scan).toBeDisabled();
  save();
  await expect(scan).toBeEnabled();
});

test("closing still shows as closed when the browser refuses storage", async ({ page, context }) => {
  await useStandIns(context);
  await context.addInitScript(() => {
    Storage.prototype.removeItem = () => {
      throw new DOMException("blocked", "SecurityError");
    };
  });
  const closeout = {
    summary: "Split boot", actual_fix: "Replaced", parts_replaced: [], labour_notes: "", recommendations: "",
    dtcs_cleared: false, case_id: null, closed_at: new Date().toISOString(),
  };
  await context.route(/\/api\/v1\/jobs\/j1\/close$/, (r) =>
    r.fulfill({ status: 200, contentType: "application/json", body: JSON.stringify({ ...job, status: "CLOSED", closeout }) }),
  );
  await page.goto("/jobs/j1/closeout");
  await page.getByLabel(/What you found/).fill("Split boot");
  await page.getByLabel(/Repair carried out/).fill("Replaced");
  await page.getByRole("button", { name: "Close job" }).click();
  await page.getByRole("button", { name: "Yes, close it" }).click();
  await expect(page.getByText(/^Job closed /)).toBeVisible();
});
