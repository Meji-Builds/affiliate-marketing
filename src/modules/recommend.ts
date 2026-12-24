import { system } from "@/core/db";
import { classifyIntent, tokens } from "./seo";
import { money } from "./util";

export type Need = { budgetCents: number | null; perSeat: boolean; seats: number | null; freeOnly: boolean; platforms: string[]; categories: string[]; features: string[]; affordable: boolean };
export type RecProduct = { id: string; slug: string; name: string; category: string; description: string; price_cents: number | null; currency: string; price_period: string; price_per_seat: boolean; free_plan: boolean; max_seats: number | null; features: string[]; strengths: string[]; limitations: string[]; platforms: string[]; rating: number | null; rating_count: number | null; rating_source: string | null; verified_at: Date | null; network?: string };
const WORDS: Record<string, number> = { one: 1, two: 2, three: 3, four: 4, five: 5, six: 6, seven: 7, eight: 8, nine: 9, ten: 10, twelve: 12, fifteen: 15, twenty: 20, thirty: 30, fifty: 50, hundred: 100 };
const PLATFORMS: Record<string, RegExp> = { iOS: /\b(ios|iphone|ipad)\b/i, Android: /\bandroid\b/i, Mac: /\bmac(os)?\b/i, Windows: /\bwindows\b/i, Linux: /\blinux\b/i, Web: /\b(web|browser).based\b/i };

/** Reads requirements from plain language against the vocabulary of the actual catalog. */
export function understand(q: string, catalog: Pick<RecProduct, "category" | "features">[]): Need {
  const t = ` ${q.toLowerCase().replace(/[’]/g, "'")} `, num = "(\\d[\\d,]*|" + Object.keys(WORDS).join("|") + ")";
  const val = (s: string) => WORDS[s] ?? Number(s.replace(/,/g, ""));
  const seat = t.match(new RegExp(`\\b(?:team|group|company|staff|agency|business)\\s+of\\s+(?:about |around |up to )?${num}\\b`)) ?? t.match(new RegExp(`\\b${num}\\s*(?:-| )?(?:people|person|users?|seats?|employees|members|freelancers|students|developers|designers)\\b`));
  const bud = t.match(/(?:[$€£]|usd\s?)\s?(\d[\d,]*(?:\.\d+)?)/) ?? t.match(/\b(?:under|below|max(?:imum)?|less than|up to|budget (?:of|is))\s+(\d[\d,]*(?:\.\d+)?)\s*(?:dollars|usd|a month|per month|\/)/);
  const want = tokens(q), score = (label: string) => { const l = tokens(label); return [...l].filter((x) => want.has(x)).length / (l.size || 1); };
  const cats = [...new Set(catalog.map((c) => c.category))].map((c) => ({ c, s: score(c) })).filter((x) => x.s >= 0.5).sort((a, b) => b.s - a.s);
  return {
    budgetCents: bud ? Math.round(Number(bud[1].replace(/,/g, "")) * 100) : null, perSeat: /\b(per|each|a|\/)\s?(user|person|seat|member)\b/.test(t),
    seats: seat ? val(seat[1]) : /\b(solo|myself|just me|freelancer|personal)\b/.test(t) ? 1 : null,
    freeOnly: /\bfree\b/.test(t) && !/\bfree trial\b/.test(t) && !/\b(ad|hassle|bug|risk)[- ]free\b/.test(t),
    platforms: Object.entries(PLATFORMS).filter(([, r]) => r.test(q)).map(([p]) => p),
    categories: cats.filter((x) => x.s === cats[0].s).map((x) => x.c), features: [...new Set(catalog.flatMap((c) => c.features))].filter((f) => score(f) >= 0.99).slice(0, 10),
    affordable: /\b(affordable|cheap|budget|inexpensive|low.cost)\b/.test(t),
  };
}
export type Match = { product: RecProduct; score: number; reasons: string[]; concerns: string[]; monthlyCents: number | null };

/** Ranks by suitability. Commission is not an input to this function, so it cannot influence the order. */
export function rank(q: string, need: Need, products: RecProduct[]): Match[] {
  const want = tokens(q), pool = need.categories.length ? products.filter((p) => need.categories.includes(p.category)) : products, out: Match[] = [];
  const cost = (p: RecProduct) => p.price_cents == null || p.price_period === "once" || /amazon/i.test(p.network ?? "") ? null : Math.round((p.price_period === "year" ? p.price_cents / 12 : p.price_cents) * (p.price_per_seat ? need.seats ?? 1 : 1));
  const costs = pool.map(cost).filter((x): x is number => x != null).sort((a, b) => a - b);
  for (const p of pool) {
    const reasons: string[] = [], concerns: string[] = [], m = cost(p); let s = 0, max = 0;
    if (need.seats && p.max_seats && p.max_seats < need.seats) continue;
    if (need.freeOnly && !p.free_plan && p.price_cents !== 0) continue;
    const cap = need.budgetCents == null ? null : need.perSeat ? need.budgetCents * (need.seats ?? 1) : need.budgetCents;
    if (cap != null) { max += 25; if (m == null) concerns.push("No current price on record, so check it against your budget"); else if (m > cap && !p.free_plan) continue; else { s += 25; reasons.push(m > cap ? "Paid plans pass your budget, but it has a free plan" : `${money(m, p.currency)} a month${need.seats && need.seats > 1 ? ` for ${need.seats} people` : ""} is within your budget`); } }
    if (need.categories.length) { max += 20; s += 20; }
    if (need.features.length) { max += 30; const hit = need.features.filter((f) => p.features.includes(f)); s += (30 * hit.length) / need.features.length; if (hit.length) reasons.push(`Lists ${hit.join(", ").toLowerCase()}`); const miss = need.features.filter((f) => !hit.includes(f)); if (miss.length) concerns.push(`Does not list ${miss.join(", ").toLowerCase()}`); }
    if (need.platforms.length) { max += 10; const hit = need.platforms.filter((x) => p.platforms.some((y) => y.toLowerCase() === x.toLowerCase())); s += (10 * hit.length) / need.platforms.length; hit.length ? reasons.push(`Runs on ${hit.join(", ")}`) : concerns.push(`${need.platforms.join(", ")} support is not listed`); }
    const text = tokens([p.name, p.description, p.category, ...p.features, ...p.strengths].join(" ")), rel = [...want].filter((x) => text.has(x)).length / (want.size || 1);
    max += 20; s += 20 * rel;
    if (!need.categories.length && !need.features.length && rel === 0) continue;
    max += need.affordable ? 20 : 5;
    if (m != null && costs.length > 1) { const pos = 1 - costs.indexOf(m) / (costs.length - 1); s += (need.affordable ? 20 : 5) * pos; if (need.affordable && pos === 1) reasons.push(`Lowest listed cost of these options${need.seats && need.seats > 1 ? ` for ${need.seats} people` : ""}: ${money(m, p.currency)} a month`); }
    if (p.free_plan) { max += 3; s += 3; if (!reasons.some((r) => r.includes("free plan"))) reasons.push("Has a free plan"); } else max += 3;
    if (p.rating != null) { max += 7; s += 7 * Math.max(0, ((p.rating * (p.rating_count ?? 0) + 175) / ((p.rating_count ?? 0) + 50) - 3) / 2); }
    if (p.limitations[0]) concerns.push(p.limitations[0]);
    if (!p.verified_at) concerns.push("These details have not been verified recently");
    out.push({ product: p, score: Math.round((s / max) * 100), reasons, concerns, monthlyCents: m });
  }
  return out.sort((a, b) => b.score - a.score || (a.monthlyCents ?? 1e12) - (b.monthlyCents ?? 1e12) || a.product.name.localeCompare(b.product.name));
}

/** Public catalog: the marketplace workspace, or one live site when embedded. Commission fields are never selected. */
export async function publicCatalog(siteId?: string) {
  const sys = system();
  return (await sys`select p.id, p.slug, p.name, p.category, p.description, p.price_cents, p.currency, p.price_period, p.price_per_seat, p.free_plan, p.max_seats, p.features, p.strengths, p.limitations, p.platforms, p.rating, p.rating_count, p.rating_source, p.verified_at, p.workspace_id, g.network, g.redirect_allowed, p.affiliate_url
    from products p join programs g on g.id = p.program_id
    where p.available and ${siteId ? sys`p.id in (select sp.product_id from site_products sp join sites s on s.id = sp.site_id where s.id = ${siteId} and s.status = 'live')` : sys`p.workspace_id = (select id from workspaces where is_marketplace)`} order by p.name limit 1000`) as unknown as (RecProduct & { workspace_id: string; redirect_allowed: boolean; affiliate_url: string })[];
}
export { classifyIntent };
