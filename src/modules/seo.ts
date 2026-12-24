import type { Tx } from "@/core/db";
import { UserError } from "@/core/errors";
import { parseCsv } from "./csv";
import { httpUrl, slugify } from "./util";

export type Intent = "transactional" | "commercial" | "navigational" | "informational";
/** Rule-based intent from wording. Cheap, repeatable and explainable; no model needed. */
export function classifyIntent(q: string): Intent {
  const s = ` ${q.toLowerCase()} `;
  if (/\b(buy|price|pricing|cost|coupon|discount|deal|deals|cheap|order|free trial|promo)\b/.test(s)) return "transactional";
  if (/\b(best|top|vs|versus|review|reviews|compare|comparison|alternative|alternatives|affordable|for (small|remote|teams?|business|freelancers?|students?|agencies))\b/.test(s)) return "commercial";
  if (/\b(login|sign in|website|official|download|app store|support)\b/.test(s)) return "navigational";
  return "informational";
}
const STOP = new Set("a an and the for of to in on with is are what how do does best top vs versus my your from by or 2024 2025 2026 2027".split(" "));
export const tokens = (s: string) => new Set(s.toLowerCase().split(/[^a-z0-9]+/).filter((t) => t.length > 1 && !STOP.has(t)).map((t) => (t.length > 4 ? t.replace(/(ies)$/, "y").replace(/([^s])s$/, "$1") : t)));
export function jaccard(a: Set<string>, b: Set<string>) { let n = 0; for (const x of a) if (b.has(x)) n++; return n / (a.size + b.size - n || 1); }
/** Greedy leader clustering on content words: the first phrase in a group names it. */
export function clusterKeywords(kw: { id: string; phrase: string }[], threshold = 0.5) {
  const groups: { label: string; t: Set<string>; ids: string[] }[] = [];
  for (const k of [...kw].sort((a, b) => a.phrase.length - b.phrase.length || a.phrase.localeCompare(b.phrase))) {
    const t = tokens(k.phrase);
    let best: (typeof groups)[number] | null = null, score = threshold;
    for (const g of groups) { const s = jaccard(t, g.t); if (s >= score) { best = g; score = s; } }
    if (best) best.ids.push(k.id); else groups.push({ label: k.phrase, t, ids: [k.id] });
  }
  return groups.map(({ label, ids }) => ({ label, ids }));
}

/** Keyword clusters with demand that no content on the site targets yet. */
export async function contentGaps(tx: Tx, siteId: string) {
  const [site] = await tx`select niche_id from sites where id = ${siteId}`;
  if (!site?.niche_id) return [];
  const ks = await tx`select cluster, sum(volume)::int as volume, avg(difficulty)::int as difficulty, array_agg(phrase order by volume desc nulls last) as phrases, mode() within group (order by intent) as intent
    from keywords where niche_id = ${site.niche_id} group by cluster order by sum(volume) desc nulls last`;
  const have = (await tx`select title, target_keyword from contents where site_id = ${siteId}`).map((c) => tokens(`${c.title} ${c.target_keyword ?? ""}`));
  return ks.filter((k) => { const t = tokens(k.cluster ?? k.phrases[0]); return !have.some((h) => [...t].filter((x) => h.has(x)).length / (t.size || 1) >= 0.8); })
    .map((k) => ({ cluster: k.cluster as string, volume: k.volume as number | null, difficulty: k.difficulty as number | null, phrases: (k.phrases as string[]).slice(0, 6), intent: k.intent as Intent, kind: suggestKind(k.phrases[0]) }));
}
export function suggestKind(p: string) {
  if (/\balternatives?\b/.test(p)) return "alternatives"; if (/\b(vs|versus|compare|comparison)\b/.test(p)) return "comparison"; if (/\breviews?\b/.test(p)) return "review";
  if (/^how to\b|\btutorial\b/.test(p)) return "tutorial"; if (/\b(deal|deals|discount|coupon)\b/.test(p)) return "deals"; if (/\b(best|top|buy)\b/.test(p)) return "guide"; return "article";
}
/** Pairs of published pages on related topics that do not link to each other. */
export async function linkSuggestions(tx: Tx, siteId: string) {
  const cs = await tx`select id, title, slug, body_md, target_keyword from contents where site_id = ${siteId} and stage = 'published'`;
  const t = cs.map((c) => tokens(`${c.title} ${c.target_keyword ?? ""}`)), out: { from: string; fromId: string; to: string; toSlug: string; relevance: number }[] = [];
  cs.forEach((a, i) => cs.forEach((b, j) => {
    if (i === j || a.body_md.includes(`/${b.slug}/`)) return;
    const r = jaccard(t[i], t[j]); if (r >= 0.15) out.push({ from: a.title, fromId: a.id, to: b.title, toSlug: b.slug, relevance: r });
  }));
  return out.sort((a, b) => b.relevance - a.relevance).slice(0, 20);
}

export type Issue = { severity: "error" | "warning"; path: string; rule: string; message: string };
const attr = (tag: string, name: string) => tag.match(new RegExp(`\\s${name}="([^"]*)"`))?.[1];
/** Technical audit of the exact files a release would serve. Errors block deployment. */
export function auditFiles(files: Map<string, { type: string; body: string }>): { issues: Issue[]; pages: number; score: number } {
  const issues: Issue[] = [], titles = new Map<string, string>(), pages = [...files].filter(([, f]) => f.type.startsWith("text/html"));
  const inbound = new Set<string>(["/"]);
  const add = (severity: Issue["severity"], path: string, rule: string, message: string) => issues.push({ severity, path, rule, message });
  for (const [path, f] of pages) {
    const h = f.body, noindex = /<meta name="robots" content="noindex/.test(h);
    const title = h.match(/<title>([^<]*)<\/title>/)?.[1] ?? "", desc = h.match(/<meta name="description" content="([^"]*)"/)?.[1] ?? "";
    if (!title) add("error", path, "title", "Missing title");
    if (!noindex) {
      if (title.length > 65) add("warning", path, "title-length", `Title is ${title.length} characters; search results cut off near 60`);
      if (titles.has(title)) add("warning", path, "duplicate-title", `Same title as ${titles.get(title)}`); else titles.set(title, path);
      if (!desc) add("warning", path, "description", "Missing meta description"); else if (desc.length > 165) add("warning", path, "description-length", `Description is ${desc.length} characters`);
      if (!/<link rel="canonical"/.test(h)) add("error", path, "canonical", "Missing canonical link");
    }
    const h1 = (h.match(/<h1[\s>]/g) ?? []).length; if (h1 !== 1) add("error", path, "h1", `${h1} h1 headings; expected one`);
    if (!/<html lang="[a-z-]+/i.test(h)) add("error", path, "lang", "Missing page language");
    for (const img of h.match(/<img[^>]*>/g) ?? []) if (attr(img, "alt") === undefined) add("error", path, "alt", "Image without alt text");
    for (const m of h.matchAll(/<script type="application\/ld\+json">([\s\S]*?)<\/script>/g)) try { const d = JSON.parse(m[1]); if (!d["@context"] || !(d["@type"] || d["@graph"])) add("error", path, "structured-data", "Structured data has no @context or @type"); } catch { add("error", path, "structured-data", "Structured data is not valid JSON"); }
    const sponsored = /rel="sponsored/.test(h); if (sponsored && !/class="disclosure"/.test(h)) add("error", path, "disclosure", "Affiliate links without a disclosure on the page");
    for (const a of h.match(/<a\s[^>]*>/g) ?? []) {
      const href = attr(a, "href") ?? ""; if (!href.startsWith("%%BASE%%/")) continue;
      const p = href.slice(8).split(/[?#]/)[0]; inbound.add(p);
      if (!files.has(p)) add("error", path, "broken-link", `Links to ${p}, which does not exist`);
    }
    if (h.length > 400_000) add("warning", path, "page-weight", `HTML is ${Math.round(h.length / 1024)} KB`);
  }
  for (const [p, f] of pages) if (!inbound.has(p) && p !== "/404.html" && !/noindex/.test(f.body)) add("warning", p, "orphan", "No other page links here");
  const errors = issues.filter((i) => i.severity === "error").length;
  return { issues: issues.slice(0, 300), pages: pages.length, score: Math.max(0, Math.round(100 - (errors * 10 + (issues.length - errors) * 2) / Math.max(1, pages.length / 5))) };
}

/** Imports a Search Console performance export: date, page, query, clicks, impressions, position. */
export async function importSearchMetrics(tx: Tx, ws: string, siteId: string, csv: string) {
  return saveSearchRows(tx, ws, siteId, parseCsv(csv).map((r) => ({ day: r.date || r.day, page: r.page || r.url || r.top_pages || "/", query: r.query || "", clicks: +r.clicks, impressions: +r.impressions, position: +r.position })));
}
export async function saveSearchRows(tx: Tx, ws: string, siteId: string, rows: { day: string; page: string; query: string; clicks: number; impressions: number; position: number }[]) {
  for (const [i, r] of rows.entries()) {
    if (!/^\d{4}-\d\d-\d\d$/.test(r.day ?? "")) throw new UserError(`Row ${i + 2}: date must look like 2026-01-31`);
    if (![r.clicks, r.impressions, r.position].every(Number.isFinite)) throw new UserError(`Row ${i + 2}: clicks, impressions and position must be numbers`);
    const path = httpUrl(r.page) ? new URL(r.page).pathname : r.page;
    await tx`insert into search_metrics (workspace_id, site_id, day, path, query, clicks, impressions, position) values (${ws}, ${siteId}, ${r.day}, ${path}, ${r.query}, ${r.clicks}, ${r.impressions}, ${r.position})
      on conflict (site_id, day, path, query) do update set clicks = excluded.clicks, impressions = excluded.impressions, position = excluded.position`;
  }
  return rows.length;
}
/** Pages whose clicks fell by 30% or more between two 28-day windows, with enough volume to mean something. */
export const decaying = (tx: Tx, siteId: string) => tx`
  with d as (select max(day) as last from search_metrics where site_id = ${siteId}),
  s as (select path, sum(clicks) filter (where day > d.last - 28)::int as now, sum(clicks) filter (where day <= d.last - 28 and day > d.last - 56)::int as before,
      avg(position) filter (where day > d.last - 28)::float as pos_now, avg(position) filter (where day <= d.last - 28 and day > d.last - 56)::float as pos_before
    from search_metrics, d where site_id = ${siteId} group by path)
  select * from s where before >= 50 and coalesce(now, 0) < before * 0.7 order by before - coalesce(now, 0) desc limit 50`;
export const vitals = (tx: Tx, siteId: string) => tx`
  select metric, count(*)::int as n, percentile_cont(0.75) within group (order by value)::float as p75 from web_vitals where site_id = ${siteId} and created_at > now() - interval '28 days' group by metric`;
export const slugFor = slugify;
