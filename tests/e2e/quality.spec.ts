import AxeBuilder from "@axe-core/playwright"; import { expect, test, type Page } from "@playwright/test"; import postgres from "postgres";
import { CATALOG } from "../fixtures"; import { e2eEnv } from "../../playwright.config"; import { button, dialog, signIn, signUp, toast } from "./helpers";
/** Accessibility, layout, security headers and access control, in a workspace of its own. */
test.describe.configure({ mode: "parallel" });
// The sign-up limit counts by address, so each browser context gets its own.
const address = () => `198.51.100.${Math.floor(Math.random() * 250)}`;
const user = { name: "Grace Example", email: "", password: "correct horse battery" }; let tag = "", slug = "", p: Page, site = "", article = "";
const PAGES = ["", "/approvals", "/notifications", "/opportunities", "/products", "/products?tab=import", "/websites", "/content", "/content?tab=calendar", "/media", "/seo", "/campaigns", "/campaigns?tab=posts", "/links", "/experiments", "/revenue", "/revenue?tab=import", "/costs", "/reports", "/agents", "/agents?tab=proposals", "/workflows", "/integrations", "/health", "/health?tab=audit", "/billing", "/settings", "/settings?tab=automation", "/settings?tab=members", "/settings?tab=api", "/settings?tab=account", "/support"];
const axe = async (page: Page, name: string) => { const r = await new AxeBuilder({ page: page as never }).withTags(["wcag2a", "wcag2aa", "wcag21a", "wcag21aa", "wcag22aa"]).analyze(); return (r.violations.map((v) => `${name}: ${v.id} at ${v.nodes[0].target} ${v.nodes[0].failureSummary?.slice(0, 260).replace(/\s+/g, " ")}`)); };
// One worker can run this setup more than once, so nothing here may be fixed at load time.
test.beforeAll(async ({ browser }) => { tag = Math.random().toString(36).slice(2, 8); slug = `quality-${tag}`; user.email = `grace-${tag}@example.test`; p = await (await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": address() } })).newPage(); await signUp(p, user, "Quality checks"); await p.goto("/app/products?tab=import"); await p.getByLabel("Or paste rows").fill(CATALOG); await p.getByLabel("Source").fill("Fictional test feed"); await button(p, "Import").click(); await toast(p, "3 added");
  await p.goto("/app/websites?new=1"); const d = dialog(p); await d.getByRole("textbox", { name: "Name", exact: true }).fill(`Quality ${tag}`); for (const n of ["Taskly", "PlanForge", "Solo Desk"]) await d.getByLabel(n).check(); await d.getByRole("button", { name: "Create draft" }).click(); await p.waitForURL(/websites\/[0-9a-f-]{36}/); site = p.url().split("/").pop()!;
  await p.goto(`/app/content?new=1&site=${site}&kind=comparison`); await dialog(p).getByRole("button", { name: "Start" }).click(); await p.waitForURL(/content\/[0-9a-f-]{36}/); article = p.url().split("/").pop()!; p.once("dialog", (x) => x.accept()); await button(p, "Approve and publish").click({ timeout: 30_000 }); await toast(p, "Published"); });
test.afterAll(() => p.context().close());
for (const scheme of ["light", "dark"] as const) test(`every screen meets WCAG 2.2 AA (${scheme})`, async () => {
  test.setTimeout(120_000); const found: string[] = []; await p.emulateMedia({ colorScheme: scheme }); for (const x of [...PAGES, `/websites/${site}`, `/websites/${site}?tab=home`, `/websites/${site}?tab=settings`, `/content/${article}`, `/content/${article}?tab=checks`]) { await p.goto(`/app${x}`); found.push(...(await axe(p, x || "overview"))); }
  for (const x of ["/", "/discover", "/docs/api"]) { await p.goto(x); found.push(...(await axe(p, x))); } await p.emulateMedia({ colorScheme: "light" }); expect(found).toEqual([]);
});
test("generated websites are accessible and their buttons are visible", async () => {
  for (const x of ["", "products/", "products/taskly/", "quiz/", "search/", "guides/", "disclosure/", "category/project-management/"]) { const bad: string[] = [], on = (m: any) => m.type() === "error" && bad.push(m.text()); p.on("console", on); await p.goto(`/s/${slug}/${x}`); expect(await axe(p, `site/${x}`)).toEqual([]); p.off("console", on); expect(bad).toEqual([]); }
  await p.goto(`/s/${slug}/`); expect(await p.locator(".btn").first().evaluate((e) => getComputedStyle(e).backgroundColor)).toBe("rgb(31, 95, 74)");
});
test("nothing scrolls sideways on a phone", async () => { await p.setViewportSize({ width: 375, height: 800 }); const wide: string[] = []; for (const x of [...PAGES.map((x) => `/app${x}`), `/app/websites/${site}?tab=home`, `/app/content/${article}`, "/", "/register", `/s/${slug}/`, `/s/${slug}/products/taskly/`]) { await p.goto(x); if ((await p.evaluate(() => document.documentElement.scrollWidth - innerWidth)) > 0) wide.push(x); } await p.setViewportSize({ width: 1360, height: 850 }); expect(wide).toEqual([]); });
test("keyboard: command palette opens, finds and navigates", async () => { await p.goto("/app"); await expect(button(p, /Search or jump/)).toBeEnabled(); await p.keyboard.press("Control+k"); await p.keyboard.type("taskly"); await expect(p.getByRole("option", { name: /^Taskly/ }).first()).toBeVisible(); await p.keyboard.press("Enter"); await expect(p).toHaveURL(/\/app\/products\//); });
test("signed-out visitors and other workspaces see nothing", async ({ browser }) => {
  const c = await browser.newContext({ extraHTTPHeaders: { "x-forwarded-for": address() } }), q = await c.newPage(); for (const x of ["/app", "/app/revenue", "/admin", "/app/settings/export", `/app/websites/${site}/export`, `/preview/${site}`]) { const r = await c.request.get(x, { maxRedirects: 0 }); expect([307, 401, 404], x).toContain(r.status()); }
  await signUp(q, { ...user, email: `eve-${Date.now()}@example.test` }, "Other"); for (const x of [`/app/websites/${site}`, `/app/content/${article}`]) { await q.goto(x); await expect(q.getByText("This page does not exist")).toBeVisible(); } expect((await c.request.get(`/preview/${site}`)).status()).toBe(404); expect((await c.request.get("/admin")).status()).toBe(404); await c.close();
});
test("security headers, host separation and webhook signatures", async ({ request }) => {
  const h = (await request.get("/login")).headers(); expect(h["content-security-policy"]).toContain("frame-ancestors 'none'"); expect(h["content-security-policy"]).toContain("nonce-"); expect(h["x-content-type-options"]).toBe("nosniff"); expect(h["x-powered-by"]).toBeUndefined();
  expect((await request.get("/login", { headers: { host: "evil.example" } })).status()).toBe(404);
  for (const w of ["stripe", "paystack"]) expect((await request.post(`/api/webhooks/${w}`, { data: { type: "invoice.paid" } })).status()).toBeGreaterThanOrEqual(400); expect((await request.get("/api/internal/domain-allowed?domain=evil.example")).status()).toBe(404);
  // The TLS proxy asks on an internal host name.
  expect((await request.get("/api/internal/domain-allowed?domain=localhost", { headers: { host: "web:3000" } })).status()).toBe(200);
  const cookie = (await p.context().cookies()).find((c) => /session/.test(c.name))!; expect(cookie.httpOnly).toBe(true); expect(cookie.sameSite).toBe("Lax");
});
test("a website visitor subscribes, confirms and unsubscribes", async () => {
  await p.goto(`/s/${slug}/`); await p.getByLabel("Email address").fill(`reader-${tag}@example.test`); await p.getByLabel(/Send me emails/).check(); await button(p, "Subscribe").click(); await expect(p.locator(".msg").first()).not.toBeEmpty();
  const sql = postgres(e2eEnv.DATABASE_SYSTEM_URL, { max: 1 }); try { let url = ""; await expect(async () => { const [m] = await sql`select body from outbox_messages where recipient = ${`reader-${tag}@example.test`} order by created_at desc limit 1`; url = m.body.match(/https?:\S+\/confirm\?\S+/)[0]; }).toPass({ timeout: 10_000 });
    await p.goto(url); await p.getByRole("button", { name: "Yes, subscribe me" }).click(); await expect(async () => { expect((await sql`select status from subscribers where email = ${`reader-${tag}@example.test`}`)[0].status).toBe("active"); }).toPass({ timeout: 6000 }); } finally { await sql.end(); }
});
test("emergency stop holds work and resuming releases it", async () => {
  await p.goto("/app/settings?tab=automation"); await button(p, "Stop all automation").click(); await dialog(p).getByRole("button", { name: "Stop now" }).click(); await expect(p.getByText("All automation is stopped").first()).toBeVisible();
  await p.goto("/app/agents"); await p.locator("li", { hasText: "SEO Strategist" }).getByRole("button", { name: "Run", exact: true }).click(); await dialog(p).getByRole("button", { name: "Run now" }).click(); await expect(p.getByText(/stopped/i).first()).toBeVisible();
  await p.goto("/app/settings?tab=automation"); await button(p, "Resume automation").first().click(); await expect(button(p, "Stop all automation")).toBeVisible();
});
test("signs out and back in", async () => { await p.context().clearCookies(); await signIn(p, user); });
