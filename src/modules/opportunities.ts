import { json, type Tx } from "@/core/db";
import { UserError } from "@/core/errors";
import { audit } from "@/core/platform";
import { clamp, money, pct } from "./util";

export type Evidence = "verified" | "estimated" | "missing";
export type Factor = { key: string; label: string; weight: number; value: number | null; evidence: Evidence; explain: string };
export type Score = { score: number; confidence: number; factors: Factor[]; profit: { monthlyCents: number | null; assumptions: string[] }; algorithm: string };
type Num = number | null;
export type ScoreInput = {
  country: string; seasonality: Num; contentCostCents: Num;
  keywords: { volume: Num; difficulty: Num; cpc_cents: Num; intent: string; verified: boolean }[];
  products: { price_cents: Num; price_period: string; rating: Num; rating_count: Num; verified: boolean; available: boolean;
    commission_type: string; commission_value: Num; recurring: boolean; recurring_months: Num; cookie_days: Num; epc_cents: Num; reversal_rate: Num; countries: string[]; program_verified: boolean }[];
};
export const ALGORITHM = "opportunity-v1";
/** A factor with no data counts as this, not as zero or as absent: unknown is treated as below average until proven. */
const UNKNOWN = 0.35;
const mean = (a: number[]) => a.reduce((s, x) => s + x, 0) / a.length;
const log = (v: number, lo: number, hi: number) => clamp((Math.log10(Math.max(v, 1)) - Math.log10(lo)) / (Math.log10(hi) - Math.log10(lo)));
const some = <T, K>(a: T[], f: (t: T) => K | null) => a.map(f).filter((x): x is Exclude<typeof x, null> => x != null) as K[];

/** Commission for one sale. Recurring programs are capped at 12 months, since retention is unknown. */
export function commissionPerSale(p: Pick<ScoreInput["products"][number], "price_cents" | "price_period" | "commission_type" | "commission_value" | "recurring" | "recurring_months">): Num {
  if (p.commission_value == null) return null;
  const months = p.recurring && p.price_period === "month" ? Math.min(p.recurring_months ?? 12, 12) : 1;
  if (p.commission_type === "flat") return Math.round(p.commission_value * 100) * months;
  return p.price_cents == null ? null : Math.round((p.price_cents * p.commission_value) / 100) * months;
}

export function scoreNiche(i: ScoreInput): Score {
  const f: Factor[] = [], products = i.products.filter((p) => p.available);
  const add = (key: string, label: string, weight: number, value: Num, verified: boolean, explain: string) =>
    f.push({ key, label, weight, value: value == null ? null : clamp(value), evidence: value == null ? "missing" : verified ? "verified" : "estimated", explain });
  const kw = i.keywords, vol = kw.filter((k) => k.volume != null), total = vol.reduce((s, k) => s + k.volume!, 0);
  const kwVerified = kw.length > 0 && kw.every((k) => k.verified);

  add("demand", "Search demand", 20, vol.length ? log(total, 100, 200_000) : null, kwVerified, vol.length ? `${total.toLocaleString("en-US")} searches a month across ${vol.length} keywords` : "No keyword volumes imported");
  const diff = vol.filter((k) => k.difficulty != null), dVol = diff.reduce((s, k) => s + Math.max(k.volume!, 1), 0);
  const kd = diff.length ? diff.reduce((s, k) => s + k.difficulty! * Math.max(k.volume!, 1), 0) / dVol : null;
  add("competition", "Room to rank", 14, kd == null ? null : 1 - kd / 85, kwVerified, kd == null ? "No keyword difficulty imported" : `Volume-weighted difficulty ${kd.toFixed(0)} of 100`);
  const buy = vol.filter((k) => k.intent === "commercial" || k.intent === "transactional").reduce((s, k) => s + k.volume!, 0);
  add("intent", "Commercial intent", 12, total ? buy / total / 0.6 : null, false, total ? `${pct(buy / total, 0)} of volume has buying intent, classified from wording` : "No keywords to classify");
  const cpc = some(kw, (k) => k.cpc_cents);
  add("market", "Advertiser value", 6, cpc.length ? log(mean(cpc), 20, 2000) : null, kwVerified, cpc.length ? `Average cost per click ${money(Math.round(mean(cpc)))}` : "No cost-per-click data");

  const comm = some(products, commissionPerSale), programsVerified = products.length > 0 && products.every((p) => p.program_verified && p.verified);
  add("commission", "Commission per sale", 16, comm.length ? log(mean(comm), 100, 30_000) : null, programsVerified, comm.length ? `Average ${money(Math.round(mean(comm)))} across ${comm.length} products, counting at most 12 recurring months` : "No product has both a price and a commission");
  add("recurring", "Recurring income", 6, products.length ? products.filter((p) => p.recurring).length / products.length : null, programsVerified, `${products.filter((p) => p.recurring).length} of ${products.length} products pay recurring commission`);
  const cookies = some(products, (p) => p.cookie_days);
  add("cookie", "Cookie duration", 5, cookies.length ? mean(cookies) / 90 : null, programsVerified, cookies.length ? `Average ${mean(cookies).toFixed(0)} days` : "No cookie durations recorded");
  const rated = products.filter((p) => p.rating != null);
  // Shrinks ratings with few reviews toward 3.5, so a single five-star review does not win.
  add("reputation", "Product reputation", 7, rated.length ? (mean(rated.map((p) => (p.rating! * (p.rating_count ?? 0) + 3.5 * 50) / ((p.rating_count ?? 0) + 50))) - 2.5) / 2.2 : null, programsVerified, rated.length ? `${rated.length} of ${products.length} products have a sourced rating` : "No sourced ratings");
  const geo = products.filter((p) => p.countries.length);
  add("geography", "Geographic fit", 4, geo.length ? geo.filter((p) => p.countries.includes(i.country)).length / geo.length : null, programsVerified, geo.length ? `${geo.filter((p) => p.countries.includes(i.country)).length} of ${geo.length} programs with country rules accept ${i.country}` : "No country rules recorded");
  const rev = some(products, (p) => p.reversal_rate);
  add("reliability", "Payout reliability", 4, rev.length ? 1 - mean(rev) / 0.3 : null, programsVerified, rev.length ? `Average reversal rate ${pct(mean(rev))}` : "No reversal data");
  add("seasonality", "Demand stability", 2, i.seasonality == null ? null : 1 - i.seasonality, false, i.seasonality == null ? "Seasonality not recorded" : `Seasonal swing recorded as ${pct(i.seasonality, 0)}`);

  // An explicit, conservative projection. It is an estimate and is always labelled as one.
  const epcs = some(products, (p) => p.epc_cents), clicks = total * 0.02 * 0.08;
  const perClick = epcs.length ? mean(epcs) : comm.length ? mean(comm) * 0.015 : null;
  const gross = total && perClick != null ? clicks * perClick * (1 - (rev.length ? mean(rev) : 0.1)) : null;
  const monthly = gross == null ? null : Math.round(gross - (i.contentCostCents ?? 0) / 12);
  add("profitability", "Estimated profitability", 4, monthly == null ? null : monthly <= 0 ? 0 : log(monthly, 500, 300_000), false, monthly == null ? "Needs keyword volume and commission data" : `About ${money(monthly)} a month under the stated assumptions`);

  const W = f.reduce((s, x) => s + x.weight, 0);
  const conf = f.reduce((s, x) => s + x.weight * (x.evidence === "verified" ? 1 : x.evidence === "estimated" ? 0.5 : 0), 0) / W;
  return {
    score: Math.round((f.reduce((s, x) => s + x.weight * (x.value ?? UNKNOWN), 0) / W) * 1000) / 10,
    confidence: Math.round(conf * 1000) / 1000, factors: f, algorithm: ALGORITHM,
    profit: { monthlyCents: monthly, assumptions: ["The site captures 2% of monthly searches", "8% of visitors click an affiliate link", epcs.length ? "Earnings per click as reported by the programs" : "1.5% of clicks convert", rev.length ? "Reversals at the recorded rate" : "10% of commissions are reversed", i.contentCostCents == null ? "Content cost not included" : "Content cost spread over 12 months"] },
  };
}

export async function rescore(tx: Tx, nicheId: string) {
  const [n] = await tx`select * from niches where id = ${nicheId}`;
  if (!n) throw new UserError("Niche not found", 404);
  const keywords = await tx`select volume, difficulty, cpc_cents, intent, verified from keywords where niche_id = ${nicheId}`;
  const products = await tx`
    select p.price_cents, p.price_period, p.rating, p.rating_count, p.available, p.verified_at is not null as verified, g.commission_type, g.commission_value, g.recurring, g.recurring_months,
      g.cookie_days, g.epc_cents, g.reversal_rate, g.countries, g.verified_at is not null as program_verified
    from niche_products np join products p on p.id = np.product_id join programs g on g.id = p.program_id where np.niche_id = ${nicheId}`;
  const s = scoreNiche({ country: n.country, seasonality: n.seasonality, contentCostCents: n.content_cost_cents, keywords: keywords as any, products: products as any });
  await tx`update niches set score = ${s.score}, confidence = ${s.confidence}, breakdown = ${json(tx, s)}, scored_at = now() where id = ${nicheId}`;
  return s;
}
export async function createNiche(tx: Tx, ws: string, actor: string, i: { name: string; category: string; audience?: string; country?: string; seasonality?: number | null; contentCostCents?: number | null; productIds?: string[] }) {
  if (!i.name.trim()) throw new UserError("Name the niche.");
  const [n] = await tx`insert into niches (workspace_id, name, category, audience, country, seasonality, content_cost_cents)
    values (${ws}, ${i.name.trim()}, ${i.category}, ${i.audience ?? ""}, ${(i.country || "US").toUpperCase().slice(0, 2)}, ${i.seasonality ?? null}, ${i.contentCostCents ?? null})
    on conflict (workspace_id, name) do nothing returning id`;
  if (!n) throw new UserError("A niche with that name already exists.");
  const ids = i.productIds?.length ? i.productIds : (await tx`select id from products where category = ${i.category}`).map((r) => r.id);
  await setNicheProducts(tx, ws, n.id, ids);
  await audit(tx, ws, actor, "niche.create", n.id, { name: i.name });
  await rescore(tx, n.id);
  return n.id as string;
}
export async function setNicheProducts(tx: Tx, ws: string, nicheId: string, ids: string[]) {
  await tx`delete from niche_products where niche_id = ${nicheId}`;
  await tx`insert into niche_products (workspace_id, niche_id, product_id) select ${ws}, ${nicheId}, id from products where id = any(${ids}::uuid[])`;
}
/** Proposes one candidate niche per catalog category that has at least two products and no niche yet. */
export async function discover(tx: Tx, ws: string, actor: string) {
  const cats = await tx`select category, count(*)::int as n from products p where available and not exists (select 1 from niches x where lower(x.category) = lower(p.category)) group by category having count(*) >= 2 order by n desc limit 20`;
  const ids: string[] = [];
  for (const c of cats) ids.push(await createNiche(tx, ws, actor, { name: c.category, category: c.category }));
  return ids;
}
