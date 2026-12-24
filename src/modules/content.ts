import { z } from "zod";
import { json, system, tenant, type Tx } from "@/core/db";
import { PermanentError, UserError } from "@/core/errors";
import { audit, consume, emit, notify } from "@/core/platform";
import { enqueue } from "@/core/queue";
import { aiStatus, complete } from "./ai";
import { jaccard, suggestKind } from "./seo";
import { money, slugify } from "./util";
import { faqPairs } from "./sites/render";

export const STAGES = ["research", "outline", "draft", "fact_check", "seo_review", "quality_review", "compliance_review", "approval", "published"] as const;
export type Stage = (typeof STAGES)[number] | "failed";
export const KINDS = { comparison: "Comparison", guide: "Buying guide", review: "Product overview", alternatives: "Alternatives", article: "Article", tutorial: "Tutorial", deals: "Deals", faq: "Questions and answers" } as const;
export type Kind = keyof typeof KINDS;
export type Check = { status: "pass" | "fail"; issues: { level: "error" | "warning"; message: string }[]; at: string };
type P = { id: string; slug: string; name: string; category: string; description: string; price_cents: number | null; currency: string; price_period: string; price_per_seat: boolean; free_plan: boolean; max_seats: number | null; features: string[]; strengths: string[]; limitations: string[]; platforms: string[]; rating: number | null; rating_count: number | null; rating_source: string | null; source: string; source_url: string | null; verified_at: Date | null; network: string };

export async function createContent(tx: Tx, ws: string, actor: string, i: { siteId: string; kind: Kind; title?: string; keyword?: string; productIds?: string[]; brief?: string; language?: string; scheduledAt?: Date | null; start?: boolean }) {
  if (!(i.kind in KINDS)) throw new UserError("Choose a content type.");
  const ids = i.productIds?.length ? i.productIds : (await tx`select product_id from site_products where site_id = ${i.siteId} order by position limit 6`).map((r) => r.product_id as string);
  const ps = (await loadProducts(tx, ids)).sort((a, b) => ids.indexOf(a.id) - ids.indexOf(b.id));
  if (["comparison", "alternatives"].includes(i.kind) && ps.length < 2) throw new UserError("This type needs at least two products.");
  if (i.kind === "review" && !ps.length) throw new UserError("Choose the product to cover.");
  await consume(tx, ws, "content_per_month");
  const title = i.title?.trim() || defaultTitle(i.kind, ps, i.keyword);
  const [site] = await tx`select language from sites where id = ${i.siteId}`; if (!site) throw new UserError("Choose a website.");
  const language = i.language ?? site.language; let slug = slugify(title) + (language === "en" ? "" : `-${language}`);
  if ((await tx`select 1 from contents where site_id = ${i.siteId} and slug = ${slug}`).length) slug += `-${Date.now().toString(36).slice(-4)}`;
  if (["guides", "products", "quiz", "search", "about", "disclosure", "privacy", "terms", "contact", "category"].includes(slug)) slug += "-guide";
  const [c] = await tx`insert into contents (workspace_id, site_id, kind, title, slug, target_keyword, language, brief, product_ids, scheduled_at)
    values (${ws}, ${i.siteId}, ${i.kind}, ${title}, ${slug}, ${i.keyword?.trim().toLowerCase() || null}, ${language}, ${i.brief ?? ""}, ${ps.map((p) => p.id)}::uuid[], ${i.scheduledAt ?? null}) returning id`;
  await audit(tx, ws, actor, "content.create", c.id, { title });
  if (i.start !== false) await enqueue(tx, ws, "content.advance", { contentId: c.id }, { dedupe: `content:${c.id}:0` });
  return c.id as string;
}
const names = (ps: { name: string }[]) => ps.length < 2 ? ps[0]?.name ?? "" : `${ps.slice(0, -1).map((p) => p.name).join(", ")} and ${ps.at(-1)!.name}`;
export function defaultTitle(kind: Kind, ps: P[], kw?: string) {
  const cat = ps[0]?.category ?? "product", K = kw ? kw[0].toUpperCase() + kw.slice(1) : "";
  switch (kind) {
    case "comparison": return ps.length <= 3 ? `${ps.map((p) => p.name).join(" vs ")}: price, features and limits` : K || `${cat} compared`;
    case "alternatives": return `${ps[0].name} alternatives: ${ps.length - 1} options compared`;
    case "review": return `${ps[0].name} overview: pricing, features and limitations`;
    case "deals": return `Lowest listed prices for ${cat.toLowerCase()}`;
    case "faq": return K || `${cat}: common questions`;
    case "tutorial": return K || `How to choose ${cat.toLowerCase()}`;
    default: return K || `${cat} buying guide`;
  }
}
const loadProducts = async (tx: Tx, ids: string[]) => (await tx`select p.*, g.network from products p join programs g on g.id = p.program_id where p.id = any(${ids}::uuid[])`) as unknown as P[];

// ---------------------------------------------------------------- facts and deterministic composition

/** Monthly cost for a team, from list price. Null when the price is unknown or a one-off. */
export const monthly = (p: P, seats: number) => p.price_cents == null || p.price_period === "once" ? null : Math.round((p.price_period === "year" ? p.price_cents / 12 : p.price_cents) * (p.price_per_seat ? seats : 1));
const TEAM = [1, 5, 20];
const isAmazon = (p: P) => /amazon/i.test(p.network);

/** Every number a draft may state. The fact check rejects any other figure. */
export function factSheet(ps: P[]) {
  return ps.map((p) => ({
    name: p.name, slug: p.slug, category: p.category, description: p.description,
    price: p.price_cents == null || isAmazon(p) ? "not published here" : `${money(p.price_cents, p.currency)}${p.price_per_seat ? " per user" : ""} ${{ once: "one-time", month: "per month", year: "per year" }[p.price_period]}`,
    monthly_cost_by_team_size: isAmazon(p) ? {} : Object.fromEntries(TEAM.filter((n) => !p.max_seats || n <= p.max_seats).map((n) => [n, monthly(p, n)]).filter(([, v]) => v != null).map(([n, v]) => [n, money(v as number, p.currency)])),
    free_plan: p.free_plan, max_users: p.max_seats, features: p.features, strengths: p.strengths, limitations: p.limitations, platforms: p.platforms,
    rating: p.rating == null ? null : `${p.rating} of 5 from ${p.rating_count ?? "an unstated number of"} reviews, per ${p.rating_source}`,
  }));
}
const bullets = (a: string[]) => a.map((x) => `- ${x}`).join("\n");

/**
 * Writes an article from catalog facts alone. It says only what the data supports, so it is useful
 * without a model and is the reference the fact check is built around.
 */
export function compose(kind: Kind, title: string, keyword: string | null, ps: P[]): { body: string; metaTitle: string; metaDescription: string } {
  const f = factSheet(ps), cat = (ps[0]?.category ?? "software").toLowerCase(), s: string[] = [];
  const priced = ps.map((p) => ({ p, m: isAmazon(p) ? null : monthly(p, 1) })).filter((x): x is { p: P; m: number } => x.m != null).sort((a, b) => a.m - b.m);
  const free = ps.filter((p) => p.free_plan), all = [...new Set(ps.flatMap((p) => p.features))];
  const shared = all.filter((x) => ps.every((p) => p.features.includes(x)));
  const only = (p: P) => p.features.filter((x) => ps.every((o) => o === p || !o.features.includes(x)));
  const cheapest = priced[0], dearest = priced.at(-1);

  if (ps.length > 1) {
    const lead = [`This page compares ${names(ps)} using their published prices, features and stated limits.`];
    if (cheapest && dearest && cheapest.m !== dearest.m) lead.push(`List prices start at ${money(cheapest.m, cheapest.p.currency)} a month for ${cheapest.p.name} and reach ${money(dearest.m, dearest.p.currency)} for ${dearest.p.name}, before any annual discount.`);
    lead.push(free.length === ps.length ? "All of them have a free plan." : free.length ? `${names(free)} ${free.length === 1 ? "has" : "have"} a free plan; the others do not list one.` : "None of them lists a free plan.");
    s.push(lead.join(" "), "## At a glance", "[[table]]");
  } else if (ps[0]) {
    const p = ps[0];
    s.push(`${p.name} is listed under ${cat}. ${p.description} This overview brings together its published price, features and limits so you can judge the fit before you visit the seller.`, "## Price and plans",
      `The listed price is ${f[0].price}. ${p.free_plan ? "There is a free plan, so you can check the basics before paying." : "No free plan is listed, so ask about a trial or refund terms before you commit."}`);
  }
  const costs = f.filter((x) => Object.keys(x.monthly_cost_by_team_size).length > 1);
  if (costs.length) s.push("## What it costs as a team grows", `These figures multiply the listed price by the number of users where a product charges per user.\n\n| Product | ${TEAM.map((n) => `${n} ${n === 1 ? "person" : "people"}`).join(" | ")} |\n|---|${TEAM.map(() => "---").join("|")}|\n${costs.map((x) => `| ${x.name} | ${TEAM.map((n) => (x.monthly_cost_by_team_size as Record<string, string>)[n] ?? "Over the user limit").join(" | ")} |`).join("\n")}\n\nAll amounts are per month at list price. Taxes, add-ons and discounts are not included.`);
  if (ps.length > 1) {
    s.push("## Where they differ", shared.length ? `Every option here lists ${shared.join(", ").toLowerCase()}, so those features will not decide it. The differences below might.` : "No feature is listed by every product, so start from the one you cannot do without.");
  }
  for (const [i, p] of ps.entries()) {
    const u = only(p);
    s.push(`${ps.length > 1 ? "###" : "##"} ${ps.length > 1 ? p.name : "Features and limits"}`);
    const line = [ps.length > 1 ? p.description : "", ps.length > 1 && u.length ? `It is the only one of these to list ${u.join(", ").toLowerCase()}.` : "", ps.length > 1 ? `The listed price is ${f[i].price}.` : "", p.platforms.length ? `It runs on ${names(p.platforms.map((name) => ({ name })))}.` : "", p.max_seats ? `It supports up to ${p.max_seats} users.` : "", f[i].rating ? `Its rating is ${f[i].rating}.` : ""].filter(Boolean).join(" ");
    if (line) s.push(line);
    if (p.features.length) s.push(`Listed features:\n\n${bullets(p.features)}`);
    if (p.strengths.length) s.push(`Strengths:\n\n${bullets(p.strengths)}`);
    s.push(p.limitations.length ? `Check before you choose:\n\n${bullets(p.limitations)}` : "We have no recorded limitations for it. That means the data is missing, not that there are none.", `[[cta:${p.slug}]]`);
  }
  s.push(`## How to choose ${/^[aeiou]/.test(cat) ? "an" : "a"} ${cat.replace(/s$/, "")} option`, [
    "Start with the one feature you need every day, and drop any product that does not list it.",
    "Next, work out the cost for the number of people who will use it, not the headline price.",
    ...(free.length ? [`Then try a free plan with a real task. ${names(free)} ${free.length === 1 ? "lists" : "list"} one. Confirm the sign-up terms first.`] : ["Then ask each seller for a trial that covers a real task."]),
    "Last, read the limitations again and ask the seller about any that would affect you.",
  ].map((x, i) => `${i + 1}. ${x}`).join("\n"));
  s.push("## Common questions");
  if (cheapest) s.push(`### Which option has the lowest listed price?\n\n${cheapest.p.name}, at ${money(cheapest.m, cheapest.p.currency)} a month${cheapest.p.price_per_seat ? " per user" : ""}. ${cheapest.p.limitations[0] ? `The trade-off to check is this: ${cheapest.p.limitations[0].replace(/\.$/, "").toLowerCase()}.` : "Check that it covers the features you need."}`);
  s.push(`### Is there a free plan?\n\n${free.length ? `Yes, from ${names(free)}. Free plans usually have limits, so check them against your use.` : "None is listed for the products on this page."}`);
  s.push(`### Did you test these products?\n\nNo. This page is a summary of published product information. The sources and the dates they were checked are listed below.`);
  const desc = ps.length > 1 ? `Compare ${names(ps.slice(0, 3))} on price, features and limits, with costs for different team sizes.` : `${ps[0]?.name ?? title}: listed price, features, platforms and limitations in one place.`;
  return { body: s.join("\n\n"), metaTitle: clip(title, 60), metaDescription: clip(desc, 155) };
}
const clip = (s: string, n: number) => (s.length <= n ? s : s.slice(0, n - 1).replace(/[\s:,]+\S*$/, "") + "…");

// ---------------------------------------------------------------- checks

const prose = (md: string) => md.replace(/\[\[[^\]]*\]\]/g, " ").replace(/^\|.*$/gm, " ").replace(/\]\([^)]*\)/g, " ").replace(/[#*_`>\[\]-]/g, " ");
const ok = (issues: Check["issues"]): Check => ({ status: issues.some((i) => i.level === "error") ? "fail" : "pass", issues, at: new Date().toISOString() });
const err = (message: string) => ({ level: "error" as const, message }), warn = (message: string) => ({ level: "warning" as const, message });

/** Figures with a unit (money, percent, ratings, counts of users or storage) must appear in the fact sheet or brief. */
export function factCheck(body: string, facts: unknown, brief = ""): Check {
  const hay = JSON.stringify(facts) + " " + brief, norm = (s: string) => s.replace(/[,\s]/g, "").toLowerCase().replace(/\.00$/, "");
  const known = new Set((hay.match(/[$€£₦]?\d[\d,]*(?:\.\d+)?%?/g) ?? []).flatMap((x) => [norm(x), norm(x).replace(/^[$€£₦]/, "")]));
  const issues: Check["issues"] = [], seen = new Set<string>(), text = body.replace(/\]\([^)]*\)/g, "]");
  const claim = (raw: string, n: string, why: string) => { if (!known.has(norm(n)) && !seen.has(raw)) { seen.add(raw); issues.push(err(`"${raw.trim()}" is not in the sources (${why})`)); } };
  for (const m of text.matchAll(/(?:[$€£₦]|USD |EUR |GBP |NGN )\s?(\d[\d,]*(?:\.\d+)?)/g)) claim(m[0], m[1], "price");
  for (const m of text.matchAll(/(\d[\d,]*(?:\.\d+)?)\s?(?:%|percent\b)/g)) claim(m[0], known.has(m[1] + "%") ? m[1] + "%" : m[1], "percentage");
  for (const m of text.matchAll(/(\d(?:\.\d+)?)\s?(?:\/\s?5\b|of 5\b|out of 5\b|stars?\b)/gi)) claim(m[0], m[1], "rating");
  for (const m of text.matchAll(/(\d[\d,]*(?:\.\d+)?)\s?(?:\+\s?)?(users?|customers?|teams|companies|reviews|integrations|templates|countries|[GMT]B|hours?|days?|months?|years?|times|x)\b/gi)) claim(m[0], m[1], "specification");
  return ok(issues);
}
export function complianceCheck(body: string, ps: { name: string; network?: string }[]): Check {
  const issues: Check["issues"] = [], t = prose(body);
  const rules: [RegExp, string][] = [
    [/\b(we|i|our (team|editors?|experts?))('ve| have)?\s+(personally\s+)?(tested|tried|used|reviewed hands.on|spent \w+ (hours|days|weeks))\b/i, "Claims first-hand experience that has not happened"],
    [/\b(in our (tests?|testing|experience)|hands.on (review|test)|after (using|testing) (it|this))\b/i, "Claims first-hand experience that has not happened"],
    [/\b(guaranteed? (results?|income|earnings|returns?|to (work|save))|risk.free|100% (safe|effective|guaranteed)|get rich|make \$?\d+ (a|per) (day|week|month))\b/i, "Makes a guarantee or earnings claim"],
    [/\b(only \d+ (left|remaining)|hurry|act now|offer ends (soon|tonight|today)|last chance)\b/i, "Creates false urgency"],
    [/\b(customers? (say|love|rave)|users? (say|love|rave)|according to (our )?(readers|users|customers))\b/i, "Attributes an opinion to customers without a source"],
    [/\b(cures?|treats?|heals?) (cancer|diabetes|anxiety|depression|disease)\b/i, "Makes a medical claim"],
  ];
  for (const [re, why] of rules) { const m = t.match(re); if (m) issues.push(err(`${why}: "${m[0]}"`)); }
  if (/\b(best|cheapest|lowest) price (anywhere|guaranteed|online)\b/i.test(t)) issues.push(err("Makes a price superlative that cannot be proven"));
  if (/<script|<iframe|javascript:/i.test(body)) issues.push(err("Contains script or embed code"));
  if (ps.some((p) => /amazon/i.test(p.network ?? "")) && /[$€£]\s?\d/.test(body)) issues.push(err("States a fixed price in an article that covers an Amazon product. Amazon only allows live prices"));
  for (const m of body.matchAll(/\]\((https?:\/\/[^)\s]+)/g)) if (/[?&](tag|ref|aff|affid|irclickid|subid|clickid)=/i.test(m[1])) issues.push(err("Has a raw affiliate link. Use a [[cta:product]] marker so it is tracked and disclosed"));
  return ok(issues);
}
export function seoCheck(c: { title: string; meta_title: string; meta_description: string; body_md: string; target_keyword: string | null }): Check {
  const i: Check["issues"] = [], kw = c.target_keyword?.toLowerCase();
  if (!c.meta_title) i.push(err("Missing search title")); else if (c.meta_title.length > 65) i.push(warn(`Search title is ${c.meta_title.length} characters; aim for 60 or fewer`));
  if (!c.meta_description) i.push(err("Missing search description")); else if (c.meta_description.length > 165) i.push(warn(`Search description is ${c.meta_description.length} characters; aim for 155 or fewer`));
  if ((c.body_md.match(/^## /gm) ?? []).length < 2) i.push(err("Needs at least two section headings"));
  if (/^# /m.test(c.body_md)) i.push(err("Remove the top-level heading. The page title already provides it"));
  if (kw && !`${c.title} ${c.body_md}`.toLowerCase().includes(kw)) i.push(warn(`The target keyword "${kw}" does not appear`));
  if (kw) { const n = c.body_md.toLowerCase().split(kw).length - 1, w = c.body_md.split(/\s+/).length; if (n / w > 0.03) i.push(err("Repeats the target keyword unnaturally often")); }
  return ok(i);
}
export const shingles = (md: string) => { const w = prose(md).toLowerCase().match(/[a-z0-9]+/g) ?? []; const s = new Set<string>(); for (let i = 0; i + 5 <= w.length; i++) s.add(w.slice(i, i + 5).join(" ")); return s; };
export function qualityCheck(body: string, others: { title: string; body_md: string }[]): Check {
  const i: Check["issues"] = [], t = prose(body), words = t.match(/\S+/g)?.length ?? 0;
  if (words < 250) i.push(err(`Only ${words} words of prose. Pages under 250 words are treated as thin`));
  const sent = t.split(/[.!?]\s/).filter((x) => x.trim().split(/\s+/).length > 3), avg = words / Math.max(1, sent.length);
  if (avg > 28) i.push(warn(`Sentences average ${avg.toFixed(0)} words; shorter ones read better`));
  const mine = shingles(body);
  for (const o of others) { const s = jaccard(mine, shingles(o.body_md)); if (s > 0.5) i.push(err(`${Math.round(s * 100)}% the same as "${o.title}"`)); else if (s > 0.3) i.push(warn(`${Math.round(s * 100)}% overlap with "${o.title}"`)); }
  if (/\b(lorem ipsum|TODO|TBD|\[insert)/i.test(body)) i.push(err("Contains placeholder text"));
  return ok(i);
}

// ---------------------------------------------------------------- pipeline

/** json() only tags a value with its type, so any client instance can build the parameter. */
const jsonb = (v: unknown) => json(system(), v);
const Outline = z.object({ sections: z.array(z.string()), questions: z.array(z.string()) });
const Draft = z.object({ meta_title: z.string(), meta_description: z.string(), body_md: z.string() });
const Review = z.object({ unsupported_claims: z.array(z.object({ quote: z.string(), reason: z.string() })) });

/** Runs one stage and saves it. Called repeatedly by the worker, so a crash resumes at the last finished stage. */
export async function advance(ws: string, contentId: string): Promise<{ stage: Stage; next: boolean }> {
  const st = await tenant(ws, async (tx) => {
    const [c] = await tx`select c.*, s.voice, s.name as site_name from contents c join sites s on s.id = c.site_id where c.id = ${contentId}`;
    if (!c) throw new PermanentError("Content no longer exists");
    return { c, ps: (await loadProducts(tx, c.product_ids)).sort((a, b) => c.product_ids.indexOf(a.id) - c.product_ids.indexOf(b.id)) };
  });
  const { c, ps } = st, facts = factSheet(ps), ai = aiStatus().on, base = { workspaceId: ws, contentId, siteId: c.site_id as string };
  const save = (from: Stage, to: Stage, set: Record<string, unknown>, check?: Check, version?: string) => tenant(ws, async (tx) => {
    // The revision guard drops a result computed from text that a person has edited in the meantime.
    const body = "body_md" in set; const revision = c.revision + (body ? 1 : 0);
    const checks = check ? { ...c.checks, [from]: check } : c.checks;
    const rows = await tx`update contents set ${tx({ ...set, stage: to, revision, checks: json(tx, checks) as any, updated_at: new Date() } as any)} where id = ${contentId} and stage = ${from} and revision = ${c.revision} returning id`;
    if (!rows.length) return { stage: from, next: false };
    if (body) await tx`insert into content_versions (workspace_id, content_id, revision, title, body_md, meta_title, meta_description, author, note) values (${ws}, ${contentId}, ${revision}, ${c.title}, ${set.body_md as string}, ${(set.meta_title ?? c.meta_title) as string}, ${(set.meta_description ?? c.meta_description) as string}, ${version ?? "agent:content_writer"}, ${ai ? "Drafted by the configured AI model" : "Composed from catalog data"})`;
    if (to === "failed") await notify(tx, ws, { level: "warning", title: `Content needs attention: ${c.title}`, body: check?.issues.find((x) => x.level === "error")?.message, href: `/app/content/${contentId}` });
    if (to === "approval") await emit(tx, ws, "content.ready", { contentId, siteId: c.site_id });
    return { stage: to, next: !["approval", "failed", "published"].includes(to) };
  });
  const gate = (from: Stage, to: Stage, check: Check) => save(from, check.status === "pass" ? to : "failed", {}, check);

  switch (c.stage as Stage) {
    case "research": {
      const sources = [...new Map(ps.map((p) => [p.source_url ?? `${p.source}:${p.name}`, { title: p.source_url ? `${p.name} (${p.source})` : `${p.name}, ${p.source} catalog record`, url: p.source_url, retrieved_at: p.verified_at?.toISOString() ?? null, product_id: p.id }])).values()];
      if (!ps.length && !c.brief) return save("research", "failed", {}, ok([err("There is nothing to write from. Add products or a brief with sourced facts")]));
      const stale = ps.filter((p) => !p.verified_at || Date.now() - p.verified_at.getTime() > 90 * 864e5);
      return save("research", "outline", { sources: jsonb(sources) }, ok(stale.map((p) => warn(`${p.name} data has not been verified in the last 90 days`))));
    }
    case "outline": {
      const outline = ai ? await complete({ ...base, agent: "content_research", schema: Outline, maxTokens: 3000, task: `Plan a ${KINDS[c.kind as Kind]} titled "${c.title}" for the site ${c.site_name}, in language ${c.language}. List section headings and reader questions that the supplied facts can answer.`, data: { facts, brief: c.brief, keyword: c.target_keyword } }) : { sections: ["At a glance", "Cost by team size", "Where they differ", "How to choose", "Common questions"], questions: [] };
      return save("outline", "draft", { outline: jsonb(outline) });
    }
    case "draft": {
      if (!ai && !ps.length) return save("draft", "failed", {}, ok([err("Without an AI provider, articles are composed from products. Add products, or write this one yourself")]));
      if (!ai && c.language !== "en") return save("draft", "failed", {}, ok([err("Writing in other languages needs an AI provider, or your own text")]));
      const d = ai ? await complete({ ...base, agent: "content_writer", schema: Draft, task: `Write a ${KINDS[c.kind as Kind]} titled "${c.title}" in language ${c.language}, as Markdown without a top-level heading. Follow the outline. At least 500 words of useful prose. Put [[table]] on its own line where the comparison table belongs, and [[cta:SLUG]] on its own line where a product's link belongs. Do not write affiliate links or raw HTML. Use only figures that appear in the facts or brief. End with a "Common questions" section whose questions are ### headings. Search title up to 60 characters, search description up to 155. Voice: ${JSON.stringify(c.voice).replace(/</g, "")}`, data: { facts, outline: c.outline, brief: c.brief, keyword: c.target_keyword } })
        : (() => { const x = compose(c.kind, c.title, c.target_keyword, ps); return { meta_title: x.metaTitle, meta_description: x.metaDescription, body_md: x.body }; })();
      return save("draft", "fact_check", { ...d, provider: ai ? aiStatus().detail : "Catalog composer (no AI)" });
    }
    case "fact_check": {
      const r = factCheck(c.body_md, facts, c.brief);
      if (ai && r.status === "pass") {
        const v = await complete({ ...base, agent: "fact_checker", schema: Review, maxTokens: 4000, task: "Compare the article with the facts. List every factual claim about a product that the facts and brief do not support. Quote it exactly. Return an empty list if all claims are supported. General advice is not a claim.", data: { facts, brief: c.brief, article: c.body_md } });
        r.issues.push(...v.unsupported_claims.filter((x) => c.body_md.includes(x.quote)).map((x) => err(`"${x.quote.slice(0, 140)}": ${x.reason.slice(0, 200)}`)));
        if (r.issues.some((x) => x.level === "error")) r.status = "fail";
      }
      return gate("fact_check", "seo_review", r);
    }
    case "seo_review": return gate("seo_review", "quality_review", seoCheck(c as any));
    case "quality_review": {
      const others = await tenant(ws, (tx) => tx`select title, body_md from contents where id <> ${contentId} and body_md <> '' and language = ${c.language} order by updated_at desc limit 300`);
      return gate("quality_review", "compliance_review", qualityCheck(c.body_md, others as any));
    }
    case "compliance_review": return gate("compliance_review", "approval", complianceCheck(c.body_md, ps));
    default: return { stage: c.stage, next: false };
  }
}

/** Saves a person's edit. Any change to the text sends it back through every check. */
export async function editContent(tx: Tx, ws: string, actor: string, id: string, i: { title: string; body_md: string; meta_title: string; meta_description: string; baseRevision: number }) {
  const [c] = await tx`select * from contents where id = ${id} for update`;
  if (!c) throw new UserError("Content not found", 404);
  if (c.revision !== i.baseRevision) throw new UserError("Someone else changed this while you were editing. Reload to see the latest version.", 409);
  if (!i.title.trim() || !i.body_md.trim()) throw new UserError("Add a title and some text.");
  await tx`update contents set title = ${i.title.trim()}, body_md = ${i.body_md}, meta_title = ${i.meta_title}, meta_description = ${i.meta_description}, revision = revision + 1, stage = 'fact_check', checks = '{}', updated_at = now() where id = ${id}`;
  await tx`insert into content_versions (workspace_id, content_id, revision, title, body_md, meta_title, meta_description, author) values (${ws}, ${id}, ${c.revision + 1}, ${i.title}, ${i.body_md}, ${i.meta_title}, ${i.meta_description}, ${actor})`;
  await enqueue(tx, ws, "content.advance", { contentId: id }, { dedupe: `content:${id}:${c.revision + 1}`, priority: 70 });
  await audit(tx, ws, actor, "content.edit", id, { revision: c.revision + 1 });
}
export async function retryContent(tx: Tx, ws: string, id: string) {
  const [c] = await tx`update contents set stage = case when body_md = '' then 'research' else 'fact_check' end, checks = '{}' where id = ${id} and stage = 'failed' returning revision`;
  if (!c) throw new UserError("Only failed content can be checked again.");
  await enqueue(tx, ws, "content.advance", { contentId: id }, { dedupe: `content:${id}:retry:${Date.now()}`, priority: 70 });
}
/** Approves one exact revision and publishes it, now or on its schedule. The live site changes at the next deploy. */
export async function approveContent(tx: Tx, ws: string, actor: string, id: string) {
  const [c] = await tx`select stage, revision, title, site_id, scheduled_at from contents where id = ${id} for update`;
  if (!c) throw new UserError("Content not found", 404);
  if (c.stage === "published") return { siteId: c.site_id as string, live: true };
  if (c.stage !== "approval") throw new UserError("This has not passed every check yet.");
  await tx`update contents set approved_revision = revision, approved_by = ${actor} where id = ${id}`;
  await audit(tx, ws, actor, "content.approve", id, { revision: c.revision });
  if (c.scheduled_at && c.scheduled_at > new Date()) return { siteId: c.site_id as string, live: false };
  await publish(tx, ws, id);
  return { siteId: c.site_id as string, live: true };
}
export async function publish(tx: Tx, ws: string, id: string) {
  const [c] = await tx`update contents set stage = 'published', published_at = coalesce(published_at, now()), reviewed_at = now(), updated_at = now() where id = ${id} and stage = 'approval' and approved_revision = revision returning site_id, title`;
  if (!c) return false;
  await emit(tx, ws, "content.published", { contentId: id, siteId: c.site_id });
  return true;
}
export async function unpublish(tx: Tx, ws: string, actor: string, id: string) {
  await tx`update contents set stage = 'approval', approved_revision = null where id = ${id} and stage = 'published'`;
  await audit(tx, ws, actor, "content.unpublish", id);
}
/** Published pages whose catalog facts moved after publication, or that have not been reviewed in 180 days. */
export const stale = (tx: Tx) => tx`
  select c.id, c.title, c.site_id, c.reviewed_at,
    (select jsonb_agg(jsonb_build_object('product', h.entity_name, 'field', h.field, 'from', h.old_value, 'to', h.new_value)) from catalog_changes h where h.entity = 'product' and h.entity_id = any(c.product_ids) and h.created_at > c.reviewed_at) as changes
  from contents c where c.stage = 'published' and (c.reviewed_at < now() - interval '180 days' or exists (select 1 from catalog_changes h where h.entity = 'product' and h.entity_id = any(c.product_ids) and h.created_at > c.reviewed_at)) limit 100`;
export { suggestKind, faqPairs };
