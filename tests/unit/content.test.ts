import { describe, expect, it } from "vitest";
import { complianceCheck, compose, factCheck, factSheet, qualityCheck, seoCheck } from "@/modules/content";
import { auditFiles } from "@/modules/seo";
import { buildSite, type Snapshot } from "@/modules/sites/render";
const P = (o: any) => ({ id: o.slug, category: "Project management", description: `${o.name} organises work.`, currency: "USD", price_period: "month", price_per_seat: true, free_plan: false, max_seats: null, strengths: [], limitations: ["No offline mode"], platforms: ["Web"], rating: null, rating_count: null, rating_source: null, source: "csv", source_url: null, verified_at: new Date(), network: "independent", price_cents: 800, features: ["Boards"], ...o });
const ps: any[] = [P({ slug: "a", name: "Alpha", free_plan: true }), P({ slug: "b", name: "Beta", price_cents: 1500, features: ["Boards", "Gantt charts"] })];
const facts = factSheet(ps);

describe("composed content", () => {
  const c = compose("comparison", "Alpha vs Beta", null, ps);
  it("passes its own fact, SEO, quality and compliance checks", () => { expect(factCheck(c.body, facts).issues).toEqual([]); expect(qualityCheck(c.body, []).status).toBe("pass"); expect(complianceCheck(c.body, ps).status).toBe("pass"); expect(seoCheck({ title: "Alpha vs Beta", meta_title: c.metaTitle, meta_description: c.metaDescription, body_md: c.body, target_keyword: null }).status).toBe("pass"); });
  it("states the cost for a team correctly", () => expect(c.body).toContain("| Beta | $15 | $75 | $300 |"));
});
/** Evaluation set: every line must be rejected by the named check. */
describe("output evaluation: bad claims", () => {
  it.each(["Alpha costs $9 a month.", "It has a 4.9 out of 5 rating.", "Used by 10,000 teams.", "Saves 37% of your time.", "Includes 50 GB of storage.", "Beta starts at €12."])("fact check rejects: %s", (s) => expect(factCheck(s, facts).status).toBe("fail"));
  it.each(["Alpha costs $8 per user per month.", "For 5 people, Beta costs $75.", "Consider your needs first."])("fact check accepts: %s", (s) => expect(factCheck(s, facts).status).toBe("pass"));
  it.each(["We tested Alpha for two weeks.", "I've personally used Beta.", "In our testing it was fast.", "Guaranteed results in days.", "Make $500 a day with this.", "Hurry, only 3 left.", "Customers love Alpha.", "It is the best price anywhere.", "See [it](https://x.example/?tag=me-20).", "<script>alert(1)</script>"])("compliance rejects: %s", (s) => expect(complianceCheck(s, ps).status).toBe("fail"));
  it("rejects fixed prices next to Amazon products", () => expect(complianceCheck("It costs $20.", [{ name: "x", network: "Amazon Associates" }]).status).toBe("fail"));
  it("rejects thin and duplicated pages", () => { expect(qualityCheck("Short.", []).status).toBe("fail"); const b = compose("comparison", "x", null, ps).body; expect(qualityCheck(b, [{ title: "Original", body_md: b }]).issues[0].message).toContain("100% the same"); });
  it("rejects keyword stuffing", () => expect(seoCheck({ title: "crm", meta_title: "crm", meta_description: "d", body_md: "## a\ncrm crm crm crm\n## b\ncrm crm", target_keyword: "crm" }).status).toBe("fail"));
});

const sp = (o: any): any => ({ ...P(o), redirect: true, link_code: `code-${o.slug}`, affiliate_url: "https://seller.example/", subid_param: "subid", available: true, image_url: null, verified_at: "2026-12-01T00:00:00Z", ...o });
const snap = (o: any = {}): Snapshot => ({ site: { id: "00000000-0000-4000-8000-000000000001", name: "Tool Notes", slug: "tool-notes", tagline: "Plain comparisons.", template: "editorial", language: "en", publisher: "Example Media", contact_email: "a@b.test", accent: "#1f5f4a", home: [], robots_extra: "", hide_badge: false, domain: null, image_ids: {} }, products: [sp({ slug: "a", name: "Alpha" }), sp({ slug: "b", name: "Beta", redirect: false })], contents: [{ id: "00000000-0000-4000-8000-0000000000c1", kind: "comparison", title: "Alpha vs Beta", slug: "alpha-vs-beta", language: "en", body_md: compose("comparison", "x", null, ps).body, meta_title: "Alpha vs Beta", meta_description: "Compare them.", product_ids: ["a", "b"], published_at: "2026-12-01T00:00:00Z", updated_at: "2026-12-01T00:00:00Z", sources: [] }], experiment: null, built_at: "2026-12-02T00:00:00Z", ...o });
describe("generated site", () => {
  const files = buildSite(snap()), page = files.get("/alpha-vs-beta/")!.body;
  it("has no audit errors for any template", () => { for (const template of ["editorial", "directory", "compact"] as const) { const s = snap(); s.site.template = template; expect(auditFiles(buildSite(s)).issues.filter((i) => i.severity === "error")).toEqual([]); } });
  it("has the required pages", () => { for (const p of ["/", "/guides/", "/products/", "/products/a/", "/category/project-management/", "/quiz/", "/search/", "/disclosure/", "/privacy/", "/terms/", "/404.html", "/sitemap.xml", "/robots.txt"]) expect(files.has(p), p).toBe(true); });
  it("discloses before the first affiliate link and marks links as sponsored", () => { expect(page.indexOf('class="disclosure"')).toBeLessThan(page.indexOf('rel="sponsored')); for (const m of page.match(/<a class="btn"[^>]*data-link[^>]*>/g)!) expect(m).toContain('rel="sponsored nofollow noopener"'); });
  it("redirects only where the program allows it", () => { expect(page).toContain('href="%%APP%%/go/code-a'); expect(page).not.toContain("/go/code-b"); expect(page).toContain('href="https://seller.example/"'); });
  it("escapes hostile catalog and article text", () => { const x = '"><img src=x onerror=alert(1)>', s = snap(); s.products[0].name = x; s.site.name = x; s.contents[0].body_md = `<script>alert(1)</script>\n\n[x](javascript:alert(1))\n\n[y](/quiz/"onmouseover=alert(1))\n\n${x}`; s.contents[0].title = "</script><script>alert(1)</script>"; const all = [...buildSite(s)].filter(([, f]) => f.type.startsWith("text/html")).map(([, f]) => f.body).join(""); expect(all).not.toMatch(/<img src=x/); expect(all).not.toContain("<script>alert"); expect(all).not.toContain('href="javascript:'); expect(all).not.toMatch(/"onmouseover=/); });
  it("hides stored prices for Amazon products", () => { const s = snap(); s.products[0].network = "Amazon Associates"; const f = buildSite(s); expect(f.get("/products/a/")!.body).toContain("See current price"); expect(f.get("/products/a/")!.body).not.toContain("$8"); expect(JSON.parse(f.get("/data.json")!.body).products[0].price).toBeNull(); expect(f.get("/disclosure/")!.body).toContain("As an Amazon Associate"); });
  it("the audit catches broken links, missing disclosure and missing alt text", () => { const f = buildSite(snap()); f.get("/")!.body = f.get("/")!.body.replace("</main>", '<a href="%%BASE%%/nope/">x</a><img src="a"></main>').replaceAll('class="disclosure"', ""); const r = auditFiles(f).issues.filter((i) => i.path === "/").map((i) => i.rule); expect(r).toEqual(expect.arrayContaining(["broken-link", "alt", "disclosure"])); });
});
