// The Android app shows these same pages on a phone. Nothing may be wider than
// the screen: a card pushed wider by a table hid the job's Scan and Clear codes
// buttons off to the right, and a wide top bar pushed the safety dialog off screen.
import { connectDemoCar, expect, test, useStandIns } from "./fixtures";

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
  await page.goto("/jobs/j1");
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
