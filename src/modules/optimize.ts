import { json, type Tx } from "@/core/db";
import { performance, lastDays, wilson } from "./analytics";
import { stale } from "./content";
import { contentGaps, decaying, linkSuggestions } from "./seo";
import { money, pct } from "./util";

type Prop = { agent: string; kind: string; type: string; id: string | null; title: string; why: string; evidence: object; level: "experiment" | "observational" | "rule"; priority: number };
export async function propose(tx: Tx, ws: string, p: Prop) {
  const key = `${p.kind}:${p.id ?? p.title}`;
  // A dismissed proposal stays quiet for 30 days.
  if ((await tx`select 1 from proposals where dedupe_key = ${key} and status = 'dismissed' and decided_at > now() - interval '30 days'`).length) return false;
  return (await tx`insert into proposals (workspace_id, agent, kind, target_type, target_id, title, rationale, evidence, evidence_level, priority, dedupe_key)
    values (${ws}, ${p.agent}, ${p.kind}, ${p.type}, ${p.id}, ${p.title}, ${p.why}, ${json(tx, p.evidence)}, ${p.level}, ${Math.round(Math.min(100, Math.max(0, p.priority)))}, ${key}) on conflict (workspace_id, dedupe_key) where status = 'open' do nothing returning 1`).length > 0;
}
/** Evidence floors. Below them the engine stays silent instead of guessing. */
export const MIN = { views: 300, clicks: 100, conversionsForRate: 200 };

/** Finds improvements in measured performance. Everything here is observational and is worded that way. */
export async function reviewRevenue(tx: Tx, ws: string, currency: string) {
  const r = lastDays(28); let made = 0; const add = async (p: Prop) => { if (await propose(tx, ws, p)) made++; };
  const pages = (await performance(tx, "content", currency, r)).filter((c) => (c.views ?? 0) >= MIN.views);
  if (pages.length >= 3) {
    const V = pages.reduce((s, c) => s + c.views!, 0), K = pages.reduce((s, c) => s + c.clicks, 0), avg = K / V;
    for (const c of pages) {
      const [, hi] = wilson(Math.min(c.clicks, c.views!), c.views!);
      if (hi < avg * 0.7) await add({ agent: "conversion_optimization", kind: "low_ctr", type: "content", id: c.id, title: `Few readers of "${c.label}" click through`, why: `${pct(c.clicks / c.views!)} of ${c.views} views led to a click, against ${pct(avg)} across your pages. This compares different pages, so the cause could be the topic or the audience. Move the comparison table higher, or test it with an experiment.`, evidence: { views: c.views, clicks: c.clicks, site_average: avg, upper_bound: hi, days: 28 }, level: "observational", priority: 60 + Math.min(25, c.views! / 200) });
    }
  }
  for (const p of (await performance(tx, "product", currency, lastDays(90))).filter((x) => x.clicks >= MIN.conversionsForRate)) {
    if (!p.conversions) await add({ agent: "revenue_analyst", kind: "no_conversions", type: "product", id: p.id, title: `${p.label} has had ${p.clicks} clicks and no sales`, why: `With this many clicks, the conversion rate is very likely below ${pct(3 / p.clicks, 2)}. Check that the link and tracking parameter work before you replace the product.`, evidence: { clicks: p.clicks, conversions: 0, days: 90 }, level: "observational", priority: 75 });
    const gross = p.earned + p.pending + p.reversed; if (p.reversed > gross * 0.3 && p.conversions >= 10) await add({ agent: "revenue_analyst", kind: "high_reversals", type: "product", id: p.id, title: `${p.label} loses ${pct(p.reversed / gross, 0)} of its commission to reversals`, why: `${money(p.reversed, currency)} of ${money(gross, currency)} was reversed in 90 days. Check that your page sets the right expectations.`, evidence: { reversed: p.reversed, gross, days: 90 }, level: "observational", priority: 65 });
  }
  for (const c of await tx`select c.id, c.name, c.budget_cents, coalesce(sum(l.amount_micros), 0)::bigint / 10000 as spent from campaigns c left join cost_ledger l on l.campaign_id = c.id and l.state <> 'released' where c.status = 'active' and c.budget_cents > 0 group by c.id having coalesce(sum(l.amount_micros), 0) / 10000 >= c.budget_cents * 0.8`)
    await add({ agent: "revenue_analyst", kind: "budget", type: "campaign", id: c.id, title: `${c.name} has used ${pct(c.spent / c.budget_cents, 0)} of its budget`, why: `${money(Math.round(c.spent), "USD")} of ${money(c.budget_cents, "USD")}. Raise the budget only if the campaign's earnings support it.`, evidence: { spent: c.spent, budget: c.budget_cents }, level: "rule", priority: 80 });
  return made;
}
export async function reviewSeo(tx: Tx, ws: string) {
  let made = 0; const add = async (p: Prop) => { if (await propose(tx, ws, p)) made++; };
  for (const s of await tx`select id, name from sites where status <> 'paused'`) {
    for (const g of (await contentGaps(tx, s.id)).slice(0, 5)) await add({ agent: "seo_strategist", kind: "content_gap", type: "site", id: null, title: `${s.name}: cover "${g.cluster}"`, why: `${g.volume?.toLocaleString("en-US") ?? "Unknown"} monthly searches across ${g.phrases.length} related phrases, and nothing on the site targets them.`, evidence: { ...g, siteId: s.id }, level: "rule", priority: Math.min(85, 40 + Math.log10((g.volume ?? 0) + 1) * 10) });
    for (const d of await decaying(tx, s.id)) await add({ agent: "seo_strategist", kind: "decay", type: "site", id: null, title: `${s.name}: ${d.path} is losing search clicks`, why: `Clicks fell from ${d.before} to ${d.now ?? 0} between two 28-day periods. Average position moved from ${d.pos_before?.toFixed(1) ?? "n/a"} to ${d.pos_now?.toFixed(1) ?? "n/a"}. Seasonal demand can look the same, so compare with last year.`, evidence: { ...d, siteId: s.id }, level: "observational", priority: 70 });
    for (const l of (await linkSuggestions(tx, s.id)).slice(0, 3)) await add({ agent: "seo_strategist", kind: "internal_link", type: "content", id: null, title: `Link "${l.from}" to "${l.to}"`, why: "The pages cover related topics and do not link to each other.", evidence: { ...l, siteId: s.id }, level: "rule", priority: 35 });
  }
  for (const c of await stale(tx)) await add({ agent: "content_research", kind: "refresh", type: "content", id: c.id, title: `Update "${c.title}"`, why: c.changes ? `Product facts changed after it was reviewed: ${(c.changes as any[]).slice(0, 3).map((x) => `${x.product} ${x.field.replace("_cents", "").replace("_", " ")}`).join(", ")}.` : "It has not been reviewed for 180 days.", evidence: { changes: c.changes }, level: "rule", priority: c.changes ? 85 : 45 });
  return made;
}
