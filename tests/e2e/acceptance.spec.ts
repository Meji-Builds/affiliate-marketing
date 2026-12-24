import { expect, test, type Page } from "@playwright/test";
import { CATALOG, KEYWORDS } from "../fixtures"; import { button, dialog, signUp, toast, user } from "./helpers";
/** The acceptance scenario from the product brief, step by step, in a real browser against the production build. Products are fictional. */
test.describe.configure({ mode: "serial" });
let p: Page, site = "", clickId = "", article = "";
test.beforeAll(async ({ browser }) => { p = await browser.newPage(); }); test.afterAll(() => p.close());

test("1. creates an account and workspace", async () => { await signUp(p); await expect(p.getByText("Set up your workspace")).toBeVisible(); });
test("2. imports a product catalog", async () => {
  await p.goto("/app/products?tab=import"); await p.getByLabel("Or paste rows").fill(CATALOG); await p.getByLabel("Source").fill("Fictional test feed"); await p.getByLabel(/These facts come from/).check(); await button(p, "Import").click(); await toast(p, "3 added");
  await p.goto("/app/products"); await expect(p.getByRole("link", { name: "Taskly" })).toBeVisible();
});
test("3. evaluates a niche with an explained score", async () => {
  await p.goto("/app/opportunities"); await button(p, "Find niches in my catalog").click(); await p.getByRole("link", { name: /project management/i }).click(); await expect(p.getByText("How the score was reached")).toBeVisible();
  await button(p, "Import keywords").click(); await dialog(p).getByLabel("Or paste rows").fill(KEYWORDS); await dialog(p).getByLabel("Source").fill("Fictional keyword tool"); await dialog(p).getByLabel(/come from a keyword tool/).check(); await dialog(p).getByRole("button", { name: "Import" }).click(); await toast(p, "6 imported");
  await expect(p.getByText("best project management software", { exact: true }).first()).toBeVisible();
});
test("4 and 5. selects products and generates a website", async () => {
  await p.getByRole("link", { name: "Create a website" }).click(); const d = dialog(p); await d.getByRole("textbox", { name: "Name", exact: true }).fill("Team Tools"); await d.getByLabel("Tagline").fill("Plain comparisons of project tools."); await d.getByLabel("Taskly").check(); await d.getByLabel("PlanForge").check(); await d.getByLabel("Solo Desk").check(); await d.getByLabel("Publisher").fill("Example Media"); await d.getByLabel("Contact email").fill("hello@example.test"); await d.getByRole("button", { name: "Create draft" }).click();
  await expect(p).toHaveURL(/\/app\/websites\/[0-9a-f-]{36}/); site = p.url().split("/").pop()!;
  await p.goto(`/app/websites/${site}?tab=home`); await button(p, "Text").click(); await p.getByRole("textbox", { name: "Heading" }).fill("How we compare"); await p.getByRole("textbox", { name: "Text", exact: true }).fill("We compare published facts, not guesses."); await expect(p.frameLocator("iframe").getByText("We compare published facts")).toBeVisible(); await button(p, "Save layout").click(); await toast(p, "Layout saved");
});
test("6 and 7. produces a fact-checked article and approves it", async () => {
  await p.goto(`/app/content?new=1&site=${site}&kind=comparison`); await dialog(p).getByLabel("Target keyword").fill("taskly vs planforge"); await dialog(p).getByRole("button", { name: "Start" }).click(); await expect(p).toHaveURL(/\/app\/content\/[0-9a-f-]{36}/); article = p.url().split("/").pop()!;
  await expect(button(p, "Approve and publish")).toBeVisible({ timeout: 30_000 }); await p.goto(`/app/content/${article}?tab=checks`); for (const c of ["Fact check", "Search review", "Quality and originality", "Claims and disclosure"]) await expect(p.locator("li", { hasText: c }).getByText("pass")).toBeVisible();
  // A false claim is caught before anyone can publish it.
  await p.goto(`/app/content/${article}`); const body = p.locator("#body"), good = await body.inputValue(); await body.fill(`${good}\n\nWe tested Taskly for three months and it saved our team $99,999.`); await button(p, "Save and recheck").click(); await expect(p.getByText("Fix these before it can be published")).toBeVisible({ timeout: 30_000 });
  await p.locator("#body").fill(good); await button(p, "Save and recheck").click(); await expect(button(p, "Approve and publish")).toBeVisible({ timeout: 30_000 });
});
test("8. deploys the website", async () => {
  p.once("dialog", (d) => d.accept()); await button(p, "Approve and publish").click(); await toast(p, "Published in release 1"); await p.goto("/s/team-tools/"); await expect(p.getByRole("heading", { level: 1 })).toContainText("Team Tools"); await expect(p.getByText(/affiliate/i).first()).toBeVisible();
  for (const f of ["sitemap.xml", "robots.txt", "privacy/", "disclosure/", "quiz/", "search/", "products/taskly/"]) expect((await p.request.get(`/s/team-tools/${f}`)).status(), f).toBe(200);
});
test("9. schedules distribution on the test channel", async () => {
  await p.goto("/app/integrations"); await p.locator("li", { hasText: "Test channel" }).getByRole("button", { name: "Add" }).click(); await dialog(p).getByRole("button", { name: "Add" }).click(); await toast(p, "Test channel ready");
  await p.goto(`/app/campaigns?tab=posts&new=1&content=${article}`); await dialog(p).getByRole("checkbox", { name: /Test channel/ }).check(); await dialog(p).getByLabel("Publish on (UTC)").fill(new Date(Date.now() - 60e3).toISOString().slice(0, 16)); await dialog(p).getByRole("button", { name: "Create" }).click(); await toast(p, "1 scheduled");
  await expect(async () => { await p.reload(); await expect(p.getByRole("cell", { name: "sent" })).toBeVisible({ timeout: 1500 }); }).toPass(); await expect(p.getByText("test", { exact: true }).first()).toBeVisible();
});
test("10. tracks a visit and an affiliate click", async () => {
  await p.goto("/s/team-tools/products/taskly/"); const link = p.locator("a[href*='/go/']").first(), res = p.context().waitForEvent("response", (r) => r.url().includes("/go/")); await link.click({ noWaitAfter: true }); const to = new URL((await (await res).allHeaders()).location); expect(to.host).toBe("taskly.example"); clickId = to.searchParams.get("subid")!; expect(clickId).toMatch(/^[0-9a-f-]{36}$/); for (const x of p.context().pages()) if (x !== p) await x.close();
  await p.goto("/app/links"); await expect(p.locator("main div", { has: p.locator("dt", { hasText: /^Clicks$/ }) }).last()).toContainText("1");
});
test("11. imports conversions once, and keeps test data out of revenue", async () => {
  const day = new Date().toISOString().slice(0, 10), csv = `transaction_id,click_id,status,sale,commission,currency,date\nT1,${clickId},approved,80,16.00,USD,${day}`, send = async (t: string, test: boolean) => { await p.goto("/app/revenue?tab=import"); await p.getByLabel("Network").fill("Independent"); await p.getByLabel("Or paste rows").fill(t); if (test) await p.getByLabel("This is test data").check(); await button(p, "Import").click(); };
  await send(csv.replace("T1", "X9").replace(clickId, ""), true); await toast(p, "1 added"); await p.goto("/app/revenue"); await expect(p.locator("dd").first()).toHaveText("$0");
  await send(csv, false); await toast(p, "1 added"); await send(csv, false); await toast(p, "1 unchanged"); await p.goto("/app/revenue?by=product"); await expect(p.locator("dd").first()).toHaveText("$16"); await expect(p.getByRole("row", { name: /Taskly/ })).toContainText("$16");
});
test("12. generates recommendations", async () => { await p.goto("/app/agents"); await p.locator("li", { hasText: "SEO Strategist" }).getByRole("button", { name: "Run", exact: true }).click(); await dialog(p).getByRole("button", { name: "Run now" }).click(); await toast(p, "finished"); await p.goto("/app/agents?tab=proposals"); await expect(button(p, "Dismiss").first()).toBeVisible(); });
test("13. runs a controlled workflow with an approval, live", async () => {
  await p.goto("/app/workflows"); await button(p, "Create a workflow").click(); await dialog(p).getByRole("button", { name: "Use Pick the next niche" }).click(); await expect(p).toHaveURL(/\/app\/workflows\/[0-9a-f-]{36}/); await expect(p.locator(".react-flow__node")).toHaveCount(7);
  // Raise no assumptions about the score: lower the bar in the builder, which also proves editing works.
  await p.locator(".react-flow__node", { hasText: "Niches above 50" }).click(); await p.getByLabel("Value", { exact: true }).fill("1"); await button(p, "Save").click(); await toast(p, "Saved as a new version");
  await button(p, "Run").click(); await dialog(p).getByRole("button", { name: "Run now" }).click(); await expect(p).toHaveURL(/run=/); await expect(p.getByText("needs approval").or(p.getByText("waiting")).first()).toBeVisible(); const run = p.url(); await p.goto("/app/approvals"); await button(p, "Approve").first().click(); await toast(p, "Approved"); await p.goto(run); await expect(p.getByText("succeeded").first()).toBeVisible();
});
test("14. shows costs and profitability", async () => { await p.goto("/app/costs"); await button(p, "Record a cost").click(); await dialog(p).getByLabel("Amount (USD)").fill("6"); await dialog(p).getByRole("button", { name: "Record" }).click(); await toast(p, "Cost recorded"); await expect(p.getByText(/^\$6(\.00)?$/).first()).toBeVisible(); await p.goto("/app/revenue"); await expect(p.getByText("167%")).toBeVisible(); });
test("15. hits the plan limit, then subscribes with the test provider", async () => {
  await p.goto("/app/websites?new=1"); const d = dialog(p); await d.getByRole("textbox", { name: "Name", exact: true }).fill("Second Site"); await d.getByLabel("Taskly").check(); await d.getByRole("button", { name: "Create draft" }).click(); await expect(d.getByRole("alert")).toContainText("Upgrade");
  await p.goto("/app/billing"); await p.locator("section", { has: p.getByRole("heading", { name: "Growth" }) }).getByRole("button").click(); await expect(p.getByText("Your plan is active")).toBeVisible(); await expect(p.getByText("test payment, no money moved")).toBeVisible();
});
test("16. manages several websites", async () => { await p.goto("/app/websites?new=1"); const d = dialog(p); await d.getByRole("textbox", { name: "Name", exact: true }).fill("Second Site"); await d.getByLabel("Taskly").check(); await d.getByRole("button", { name: "Create draft" }).click(); await expect(p).toHaveURL(/\/app\/websites\/[0-9a-f-]{36}/); await p.goto("/app/websites"); await expect(p.getByRole("link", { name: "Team Tools" })).toBeVisible(); await expect(p.getByRole("link", { name: "Second Site" })).toBeVisible(); expect(user.email).toBeTruthy(); });
