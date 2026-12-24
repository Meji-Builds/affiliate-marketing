import { describe, expect, it } from "vitest";
import { commissionPerSale, scoreNiche, type ScoreInput } from "@/modules/opportunities";
import { rank, understand, type RecProduct } from "@/modules/recommend";
import { classifyIntent, clusterKeywords } from "@/modules/seo";
import { evaluate, sampleSize } from "@/modules/experiments";
import { forecast, wilson } from "@/modules/analytics";
import { csvCell, parseCsv, cents } from "@/modules/csv";

const product = { price_cents: 2000, price_period: "month", rating: 4.5, rating_count: 500, verified: true, available: true, commission_type: "percent", commission_value: 20, recurring: true, recurring_months: null, cookie_days: 60, epc_cents: null, reversal_rate: 0.05, countries: [], program_verified: true };
const input = (o: Partial<ScoreInput> = {}): ScoreInput => ({ country: "US", seasonality: null, contentCostCents: null, keywords: [{ volume: 10_000, difficulty: 30, cpc_cents: 800, intent: "commercial", verified: true }], products: [product], ...o });
describe("opportunity score", () => {
  it("stays within 0 to 100 and weights sum to 100", () => { const s = scoreNiche(input()); expect(s.score).toBeGreaterThan(0); expect(s.score).toBeLessThanOrEqual(100); expect(s.factors.reduce((a, f) => a + f.weight, 0)).toBe(100); });
  it("scores an empty niche low with zero confidence, and never rewards missing data", () => { const e = scoreNiche(input({ keywords: [], products: [] })); expect(e.confidence).toBe(0); expect(e.score).toBe(35); expect(e.profit.monthlyCents).toBeNull(); });
  it("lowers confidence, not score, when the same data is unverified", () => { const v = scoreNiche(input()), u = scoreNiche(input({ keywords: input().keywords.map((k) => ({ ...k, verified: false })), products: [{ ...product, verified: false }] })); expect(u.score).toBe(v.score); expect(u.confidence).toBeLessThan(v.confidence); });
  it("moves in the right direction for each driver", () => { const b = scoreNiche(input()).score; expect(scoreNiche(input({ keywords: [{ ...input().keywords[0], difficulty: 80 }] })).score).toBeLessThan(b); expect(scoreNiche(input({ keywords: [{ ...input().keywords[0], volume: 100_000 }] })).score).toBeGreaterThan(b); expect(scoreNiche(input({ products: [{ ...product, commission_value: 2 }] })).score).toBeLessThan(b); });
  it("ignores unavailable products", () => expect(scoreNiche(input({ products: [{ ...product, available: false }] })).factors.find((f) => f.key === "commission")!.evidence).toBe("missing"));
  it("caps recurring commission at 12 months", () => { expect(commissionPerSale(product)).toBe(4800); expect(commissionPerSale({ ...product, recurring_months: 3 })).toBe(1200); expect(commissionPerSale({ ...product, recurring: false })).toBe(400); });
});

const rec = (o: Partial<RecProduct>): RecProduct => ({ id: o.name!, slug: o.name!, name: "x", category: "Project management", description: "", price_cents: 1000, currency: "USD", price_period: "month", price_per_seat: false, free_plan: false, max_seats: null, features: [], strengths: [], limitations: [], platforms: [], rating: null, rating_count: null, rating_source: null, verified_at: new Date(), ...o });
describe("recommendations", () => {
  const cat = [rec({ name: "Pricey", price_cents: 3000, price_per_seat: true, features: ["Boards"] }), rec({ name: "Cheap", price_cents: 500, price_per_seat: true, features: ["Boards"] }), rec({ name: "Tiny", price_cents: 100, max_seats: 2 }), rec({ name: "Host", category: "Web hosting" })];
  const q = "I need an affordable project management tool for a remote team of five people.";
  it("reads the example request", () => expect(understand(q, cat)).toMatchObject({ seats: 5, affordable: true, categories: ["Project management"], freeOnly: false }));
  it("ranks the affordable fit first, and drops wrong categories and seat limits", () => expect(rank(q, understand(q, cat), cat).map((m) => m.product.name)).toEqual(["Cheap", "Pricey"]));
  it("reads budgets, platforms and free plans", () => { expect(understand("free crm for android", cat)).toMatchObject({ freeOnly: true, platforms: ["Android"] }); expect(understand("hosting under $25 per month", cat)).toMatchObject({ budgetCents: 2500 }); expect(understand("something under $10 per user for 20 users", cat)).toMatchObject({ budgetCents: 1000, perSeat: true, seats: 20 }); });
  it("excludes options over a hard budget", () => { const x = "project management for 5 people under $30"; expect(rank(x, understand(x, cat), cat).map((m) => m.product.name)).toEqual(["Cheap"]); });
  it("cannot be influenced by commission", () => { const n = understand(q, cat), base = rank(q, n, cat).map((m) => [m.product.name, m.score]); const bribed = cat.map((p) => ({ ...p, commission_value: p.name === "Pricey" ? 90 : 1, epc_cents: 9999 })); expect(rank(q, n, bribed).map((m) => [m.product.name, m.score])).toEqual(base); });
});
describe("seo helpers", () => {
  it("classifies intent", () => { expect(classifyIntent("taskly pricing")).toBe("transactional"); expect(classifyIntent("best crm")).toBe("commercial"); expect(classifyIntent("what is a crm")).toBe("informational"); expect(classifyIntent("taskly login")).toBe("navigational"); });
  it("groups similar phrases", () => { const g = clusterKeywords([{ id: "1", phrase: "best crm software" }, { id: "2", phrase: "crm software for startups" }, { id: "3", phrase: "email hosting" }]); expect(g).toHaveLength(2); });
});
describe("statistics", () => {
  it("matches the standard sample size for 10% vs 12%", () => expect(Math.abs(sampleSize(0.1, 0.2) - 3841)).toBeLessThan(10));
  it("refuses a verdict before the planned sample, even with a huge gap", () => expect(evaluate({ n: 90, k: 1 }, { n: 95, k: 60 }, 1000).state).toBe("collecting"));
  it("detects a real difference, and none", () => { expect(evaluate({ n: 5000, k: 500 }, { n: 5000, k: 650 }, 4000).state).toBe("variant"); expect(evaluate({ n: 5000, k: 500 }, { n: 5000, k: 505 }, 4000).state).toBe("no_difference"); });
  it("flags a broken split", () => expect(evaluate({ n: 6000, k: 500 }, { n: 5000, k: 650 }, 4000).state).toBe("invalid"));
  it("holds the false positive rate near 5%", () => { let hit = 0, seed = 7; const rnd = () => ((seed = (seed * 48271) % 2147483647) / 2147483647); for (let i = 0; i < 1000; i++) { let a = 0, b = 0; for (let j = 0; j < 1000; j++) { if (rnd() < 0.1) a++; if (rnd() < 0.1) b++; } if (evaluate({ n: 1000, k: a }, { n: 1000, k: b }, 1000).state !== "no_difference") hit++; } expect(hit).toBeGreaterThan(25); expect(hit).toBeLessThan(80); });
  it("computes Wilson bounds", () => { const [l, h] = wilson(10, 100); expect(l).toBeCloseTo(0.0552, 3); expect(h).toBeCloseTo(0.1744, 3); });
  it("does not forecast from thin data", () => { expect(forecast([1, 2, 3], 30).ok).toBe(false); const f = forecast(Array.from({ length: 28 }, (_, i) => 10 + i), 7); expect(f).toMatchObject({ ok: true, total: 287 }); });
});
describe("csv", () => {
  it("parses quotes, commas, newlines and CRLF", () => expect(parseCsv('A Name,b\r\n"x, ""y""\nz",2\r\n')).toEqual([{ a_name: 'x, "y"\nz', b: "2" }]));
  it("reads amounts", () => { expect(cents("$1,234.50")).toBe(123450); expect(cents("")).toBeNull(); expect(() => cents("abc")).toThrow(); });
  it("defuses spreadsheet formulas", () => { expect(csvCell("=1+1")).toBe("'=1+1"); expect(csvCell(-5)).toBe("-5"); });
});
