import { expect, test, useStandIns } from "./fixtures";

// With an element of ours in <head>, React sometimes restarted there while hydrating and then
// resumed <body> at the wrong node (error #418), redrawing the page. It only happened on some
// loads, so check where the script sits as well as looking for the error.
test("the saved theme is set before the page draws, without a script in <head>", async ({ page, context }) => {
  await useStandIns(context, { signedIn: true });
  await context.addInitScript(() => localStorage.setItem("rootcause.theme", "daylight"));
  const errors: string[] = [];
  page.on("pageerror", (e) => errors.push(e.message));

  const html = (await (await page.goto("/devices"))!.text()) ?? "";
  const script = html.indexOf("classList.add(");
  expect(script).toBeGreaterThan(html.indexOf("<body"));
  expect(script).toBeLessThan(html.indexOf("<main"));

  await expect(page.locator("html")).toHaveClass(/daylight/);
  await expect(page.getByRole("heading", { level: 1 })).toBeVisible();
  expect(errors).toEqual([]);
});
