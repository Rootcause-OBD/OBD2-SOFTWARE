import { expect, me, test, useStandIns } from "./fixtures";

/** Session grant for the stand-in API's sign-in. */
const grant = () => ({
  access_token: `e30.${Buffer.from(JSON.stringify({ exp: Math.floor(Date.now() / 1000) + 36_000 })).toString("base64url")}.sig`,
  tenant_id: "t1",
  user_id: "u1",
  workspaces: me.workspaces,
});

// "\" counts as "/" in a URL, and browsers drop tabs, so both spell "//elsewhere".
for (const next of ["/\\elsewhere.example/x", "/\t/elsewhere.example/x", "//elsewhere.example/x"]) {
  test(`signing in never leaves the site for next=${JSON.stringify(next)}`, async ({ page, context }) => {
    await useStandIns(context, { signedIn: false });
    await context.route("**/api/v1/auth/login", (r) => r.fulfill({ json: grant(), headers: { "access-control-allow-origin": "*" } }));
    await context.route("**://elsewhere.example/**", (r) => r.fulfill({ body: "elsewhere" }));
    await page.goto(`/signin?next=${encodeURIComponent(next)}`);
    await page.getByLabel("Email").fill("tech@example.com.au");
    await page.getByLabel("Password").fill("correct horse battery");
    await page.getByRole("button", { name: "Sign in", exact: true }).click();
    await expect(page).toHaveURL(/127\.0\.0\.1:\d+\/home$/);
  });
}

test("signing out forgets the last vehicle and Copilot questions", async ({ page, context }) => {
  await useStandIns(context, { signedIn: true });
  await page.goto("/jobs/j1");
  await expect(page.getByRole("heading", { name: /2008 BMW 320i/ }).first()).toBeVisible();
  await page.evaluate(() => sessionStorage.setItem("rootcause.copilot.j1", "[]"));
  await page.getByRole("button", { name: /Sam Tech|Account/ }).first().click();
  await page.getByText("Sign out", { exact: true }).click();
  await expect(page).toHaveURL(/\/signin/);
  const left = await page.evaluate(() => [...Object.keys(localStorage), ...Object.keys(sessionStorage)].filter((k) => /activeJob|copilot|session$/.test(k)));
  expect(left).toEqual([]);
});

test("a Copilot answer that arrives after sign-out isn't kept", async ({ page, context }) => {
  await useStandIns(context, { signedIn: true });
  let release = () => {};
  const held = new Promise<void>((resolve) => { release = resolve; });
  await context.route("**/api/v1/diagnose/j1/ask", async (r) => {
    await held;
    await r.fulfill({
      json: { answer: "Check the hose.", recommended_next_step: "", cited_nodes: [] },
      headers: { "access-control-allow-origin": "*" },
    });
  });
  await page.goto("/jobs/j1/copilot");
  await page.getByLabel("Your question").fill("Why does it stall?");
  const asked = page.waitForRequest("**/diagnose/j1/ask");
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await asked;
  await page.getByRole("button", { name: /Sam Tech|Account/ }).first().click();
  await page.getByText("Sign out", { exact: true }).click();
  await expect(page).toHaveURL(/\/signin/);
  const answered = page.waitForResponse("**/diagnose/j1/ask");
  release();
  await answered;
  await page.waitForTimeout(300);
  expect(await page.evaluate(() => sessionStorage.getItem("rootcause.copilot.j1"))).toBeNull();
});

test("a Copilot answer still shows when the browser can't store it", async ({ page, context }) => {
  await useStandIns(context, { signedIn: true });
  await context.route("**/api/v1/diagnose/j1/ask", (r) =>
    r.fulfill({
      json: { answer: "Check the hose.", recommended_next_step: "", cited_nodes: [] },
      headers: { "access-control-allow-origin": "*" },
    }),
  );
  await page.goto("/jobs/j1/copilot");
  await page.getByLabel("Your question").fill("Why does it stall?");
  await page.evaluate(() => {
    Storage.prototype.setItem = () => {
      throw new DOMException("full", "QuotaExceededError");
    };
  });
  await page.getByRole("button", { name: "Ask", exact: true }).click();
  await expect(page.getByText("Check the hose.")).toBeVisible();
  await expect(page.getByLabel("Your question")).toHaveValue("");
});
