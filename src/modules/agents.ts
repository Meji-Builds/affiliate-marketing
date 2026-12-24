import { z } from "zod";
import { json, tenant, type Tx } from "@/core/db";
import { PermanentError, PolicyError, messageOf } from "@/core/errors";
import { notify } from "@/core/platform";
import { enqueue } from "@/core/queue";
import { stopReason } from "@/core/policy";
import { attempt } from "./actions";
import { overview, lastDays, performance } from "./analytics";
import { complianceCheck, createContent, KINDS, type Kind } from "./content";
import { draftPost } from "./distribution";
import { checkExperiments } from "./experiments";
import { discover, rescore } from "./opportunities";
import { propose, reviewRevenue, reviewSeo } from "./optimize";
import { contentGaps } from "./seo";
import { money } from "./util";

type ToolCtx = { ws: string; agent: string; actor: string };
/** Every capability an agent can hold. An agent can only call the tools its definition names. */
const TOOLS = {
  "niches.discover": (tx: Tx, c: ToolCtx) => discover(tx, c.ws, c.actor),
  "niches.rescore": async (tx: Tx) => { const out = []; for (const n of await tx`select id, name from niches where status <> 'rejected'`) out.push({ id: n.id, name: n.name, ...(({ score, confidence }) => ({ score, confidence }))(await rescore(tx, n.id)) }); return out.sort((a, b) => b.score - a.score); },
  "niches.missing": async (tx: Tx) => (await tx`select id, name, breakdown from niches where status <> 'rejected' and breakdown is not null`).map((n) => ({ id: n.id as string, name: n.name as string, missing: (n.breakdown.factors as any[]).filter((f) => f.evidence === "missing").sort((a, b) => b.weight - a.weight) })),
  "catalog.audit": async (tx: Tx) => ({
    unverified: (await tx`select id, name from products where verified_at is null or verified_at < now() - interval '90 days' limit 100`) as any[], thin: (await tx`select id, name from products where cardinality(features) < 2 or description = '' limit 100`) as any[],
    unavailable: (await tx`select distinct p.id, p.name from products p join site_products s on s.product_id = p.id where not p.available`) as any[] }),
  "links.queue_check": async (tx: Tx, c: ToolCtx) => { const rows = await tx`select id from products where available`; for (const r of rows) await enqueue(tx, c.ws, "link.check", { productId: r.id }, { priority: 20, dedupe: `link:${r.id}:${Math.floor(Date.now() / (7 * 864e5))}`, maxAttempts: 3 }); return { queued: rows.length }; },
  "seo.review": (tx: Tx, c: ToolCtx) => reviewSeo(tx, c.ws),
  "seo.gaps": (tx: Tx, _c: ToolCtx, a: { siteId: string }) => contentGaps(tx, a.siteId),
  "content.create": (tx: Tx, c: ToolCtx, a: { siteId: string; kind: Kind; keyword?: string; title?: string; productIds?: string[]; brief?: string }) => createContent(tx, c.ws, c.actor, a),
  "content.blocked": async (tx: Tx) => (await tx`select id, title, stage, checks from contents where stage = 'failed' order by updated_at desc limit 50`) as any[],
  "content.ready": async (tx: Tx) => (await tx`select id, title, revision from contents where stage = 'approval' and approved_revision is null order by updated_at limit 25`) as any[],
  "content.published": async (tx: Tx) => (await tx`select c.id, c.title, c.body_md, c.site_id, (select jsonb_agg(jsonb_build_object('name', p.name, 'network', g.network)) from products p join programs g on g.id = p.program_id where p.id = any(c.product_ids)) as ps from contents c where stage = 'published'`) as any[],
  "content.publish": (tx: Tx, c: ToolCtx, a: { contentId: string; title: string; revision: number }) => attempt(tx, c.ws, c.actor, "content.publish", `Publish "${a.title}"`, { contentId: a.contentId, revision: a.revision }, `publish:${a.contentId}`),
  "site.create": (tx: Tx, c: ToolCtx, a: { name: string; nicheId: string; productIds: string[]; tagline?: string }) => attempt(tx, c.ws, c.actor, "site.create", `Create the website "${a.name}"`, a, `site:${a.nicheId}`),
  "site.deploy": (tx: Tx, c: ToolCtx, a: { siteId: string; name: string }) => attempt(tx, c.ws, c.actor, "site.deploy", `Deploy ${a.name}`, { siteId: a.siteId }, `deploy:${a.siteId}`),
  "posts.draft": (tx: Tx, c: ToolCtx, a: { channel: string; integrationId: string; contentId: string }) => draftPost(tx, c.ws, c.actor, a),
  "posts.publish": (tx: Tx, c: ToolCtx, a: { postId: string; title: string; channel: string }) => attempt(tx, c.ws, c.actor, "social.post", `Post "${a.title}" to ${a.channel}`, { postId: a.postId }),
  "channels.list": async (tx: Tx) => (await tx`select id, provider, label from integrations where status = 'connected' and provider in ('telegram','wordpress','facebook','x','linkedin','test_channel')`) as any[],
  "experiments.check": (tx: Tx, c: ToolCtx) => checkExperiments(tx, c.ws),
  "revenue.review": async (tx: Tx, c: ToolCtx) => { const [w] = await tx`select currency from workspaces where id = ${c.ws}`; return reviewRevenue(tx, c.ws, w.currency); },
  "revenue.summary": async (tx: Tx, c: ToolCtx) => { const [w] = await tx`select currency from workspaces where id = ${c.ws}`; return { currency: w.currency as string, ...(await overview(tx, w.currency, lastDays(28))), top: (await performance(tx, "product", w.currency, lastDays(28))).slice(0, 5) }; },
  "proposals.create": (tx: Tx, c: ToolCtx, a: Omit<Parameters<typeof propose>[2], "agent">) => propose(tx, c.ws, { ...a, agent: c.agent }),
  "proposals.resolve": async (tx: Tx) => {
    // Conflict rule: advice to grow and advice to replace the same target cannot both stand. Higher priority wins.
    const rows = await tx`update proposals set status = 'superseded', decided_at = now() where id in (select b.id from proposals a join proposals b on a.target_type = b.target_type and a.target_id = b.target_id and a.id <> b.id and a.status = 'open' and b.status = 'open' and (a.priority, a.id) > (b.priority, b.id) where a.kind in ('no_conversions','high_reversals') and b.kind in ('low_ctr','promote')) returning title`;
    return rows.map((r) => r.title as string); },
  "system.failures": async (tx: Tx) => ({
    agents: (await tx`select agent, count(*)::int as failures from agent_runs where status = 'failed' and started_at > now() - interval '24 hours' group by agent having count(*) >= 3`) as any[],
    stuck: (await tx`select id, workflow_id from workflow_runs where status = 'running' and started_at < now() - interval '24 hours' and not exists (select 1 from workflow_steps s where s.run_id = workflow_runs.id and s.status in ('queued','running','waiting'))`) as any[],
    jobs: (await tx`select kind, count(*)::int as failures from jobs where status = 'failed' and finished_at > now() - interval '24 hours' group by kind`) as any[],
    approvals: ((await tx`select count(*)::int as n from approvals where status = 'pending' and created_at < now() - interval '48 hours'`)[0].n as number) }),
  "agents.pause": async (tx: Tx, c: ToolCtx, a: { agent: string; reason: string }) => { await tx`insert into agent_settings (workspace_id, agent, paused) values (${c.ws}, ${a.agent}, true) on conflict (workspace_id, agent) do update set paused = true`; await notify(tx, c.ws, { level: "critical", title: `The ${AGENTS[a.agent]?.name ?? a.agent} was paused`, body: a.reason, href: "/app/agents" }); return true; },
  "memory.get": async (tx: Tx, c: ToolCtx, a: { key: string }) => (await tx`select value from agent_memory where agent = ${c.agent} and key = ${a.key}`)[0]?.value ?? null,
  "memory.set": async (tx: Tx, c: ToolCtx, a: { key: string; value: unknown }) => { await tx`insert into agent_memory (workspace_id, agent, key, value) values (${c.ws}, ${c.agent}, ${a.key}, ${json(tx, a.value)}) on conflict (workspace_id, agent, key) do update set value = excluded.value, updated_at = now()`; return true; },
};
export type ToolName = keyof typeof TOOLS;
type Use = <K extends ToolName>(name: K, ...args: Parameters<(typeof TOOLS)[K]> extends [any, any, infer A] ? [A] : []) => Promise<Awaited<ReturnType<(typeof TOOLS)[K]>>>;
type Agent = { name: string; role: string; usesAi: boolean; tools: ToolName[]; input: z.ZodType<any>; run?: (use: Use, input: any) => Promise<object> };

const none = z.object({}).passthrough(), site = z.object({ siteId: z.uuid(), count: z.coerce.number().int().min(1).max(10).default(3) }).passthrough();
/** Agents without `run` do their work inside the content pipeline, one stage each, under the same limits. */
export const AGENTS: Record<string, Agent> = {
  opportunity_research: { name: "Opportunity Research Agent", role: "Finds candidate niches in the catalog and keeps their scores current.", usesAi: false, tools: ["niches.discover", "niches.rescore", "memory.get", "memory.set"], input: none, run: async (use) => {
    const created = await use("niches.discover"), ranked = await use("niches.rescore"), before = ((await use("memory.get", { key: "scores" })) ?? {}) as Record<string, number>;
    const moved = ranked.filter((n) => before[n.id] != null && Math.abs(before[n.id] - n.score) >= 5).map((n) => ({ name: n.name, from: before[n.id], to: n.score }));
    await use("memory.set", { key: "scores", value: Object.fromEntries(ranked.map((n) => [n.id, n.score])) });
    return { created: created.length, moved, top: ranked.slice(0, 5) }; } },
  market_intelligence: { name: "Market Intelligence Agent", role: "Finds the missing evidence that would change a niche's score the most.", usesAi: false, tools: ["niches.missing", "proposals.create"], input: none, run: async (use) => {
    let n = 0; for (const x of await use("niches.missing")) if (x.missing.length && await use("proposals.create", { kind: "missing_evidence", type: "niche", id: x.id, title: `Add ${x.missing[0].label.toLowerCase()} data for ${x.name}`, why: `${x.missing[0].explain}. This factor carries ${x.missing[0].weight}% of the score and counts as below average until it is known.`, evidence: { missing: x.missing.map((f: any) => f.label) }, level: "rule", priority: 30 + x.missing[0].weight })) n++;
    return { proposals: n }; } },
  product_discovery: { name: "Product Discovery Agent", role: "Audits the catalog for unverified, incomplete and unavailable products, and queues link checks.", usesAi: false, tools: ["catalog.audit", "links.queue_check", "proposals.create"], input: none, run: async (use) => {
    const a = await use("catalog.audit"), q = await use("links.queue_check");
    for (const p of a.unavailable) await use("proposals.create", { kind: "unavailable", type: "product", id: p.id, title: `Replace ${p.name}`, why: "A live website features this product, but it is marked unavailable.", evidence: {}, level: "rule", priority: 88 });
    return { unverified: a.unverified.length, incomplete: a.thin.length, unavailable: a.unavailable.length, linksQueued: q.queued }; } },
  seo_strategist: { name: "SEO Strategist Agent", role: "Finds content gaps, pages losing traffic and missing internal links.", usesAi: false, tools: ["seo.review"], input: none, run: async (use) => ({ proposals: await use("seo.review") }) },
  content_research: { name: "Content Research Agent", role: "Turns the largest keyword gaps on a website into content briefs, and outlines articles.", usesAi: true, tools: ["seo.gaps", "content.create"], input: site, run: async (use, i) => {
    const gaps = (await use("seo.gaps", { siteId: i.siteId })).slice(0, i.count), ids: string[] = [];
    for (const g of gaps) ids.push(await use("content.create", { siteId: i.siteId, kind: g.kind as Kind, keyword: g.phrases[0] }));
    return { contentIds: ids, note: gaps.length ? undefined : "No keyword gaps found. Import keywords for the website's niche." }; } },
  content_writer: { name: "Content Writer Agent", role: "Drafts one requested article. Drafting itself runs as a pipeline stage.", usesAi: true, tools: ["content.create"], input: z.object({ siteId: z.uuid(), kind: z.enum(Object.keys(KINDS) as [Kind, ...Kind[]]).default("guide"), title: z.string().optional(), keyword: z.string().optional(), brief: z.string().max(5000).optional() }).passthrough(), run: async (use, i) => ({ contentId: await use("content.create", { siteId: i.siteId, kind: i.kind, title: i.title, keyword: i.keyword, brief: i.brief }) }) },
  fact_checker: { name: "Fact-Checking Agent", role: "Rejects any figure or claim the sources do not support, and reports blocked articles.", usesAi: true, tools: ["content.blocked"], input: none, run: async (use) => { const b = await use("content.blocked"); return { blocked: b.length, items: b.map((c) => ({ id: c.id, title: c.title, issues: Object.values(c.checks as Record<string, any>).flatMap((x) => x.issues ?? []).filter((x: any) => x.level === "error").map((x: any) => x.message).slice(0, 3) })) }; } },
  website_builder: { name: "Website Builder Agent", role: "Creates a draft website from a scored niche, and requests deployment.", usesAi: false, tools: ["site.create", "site.deploy"], input: z.object({ siteId: z.uuid().optional(), name: z.string().optional(), nicheId: z.uuid().optional(), productIds: z.array(z.uuid()).optional(), tagline: z.string().optional() }).passthrough(), run: async (use, i) => {
    if (i.siteId) return use("site.deploy", { siteId: i.siteId, name: i.name ?? "website" });
    if (!i.name || !i.nicheId || !i.productIds?.length) throw new PermanentError("Needs a name, a niche and products, or an existing website to deploy");
    return use("site.create", i); } },
  distribution: { name: "Distribution Agent", role: "Adapts published content for each connected channel and requests publication.", usesAi: false, tools: ["channels.list", "posts.draft", "posts.publish"], input: z.object({ contentId: z.uuid() }).passthrough(), run: async (use, i) => {
    const out = []; for (const c of await use("channels.list")) { const postId = await use("posts.draft", { channel: c.provider, integrationId: c.id, contentId: i.contentId }); out.push({ channel: c.label, postId, ...(await use("posts.publish", { postId, title: c.label, channel: c.label })) }); }
    return { posts: out, note: out.length ? undefined : "No connected channels" }; } },
  conversion_optimization: { name: "Conversion Optimization Agent", role: "Watches running experiments and flags them only when the planned sample is reached.", usesAi: false, tools: ["experiments.check"], input: none, run: async (use) => { await use("experiments.check"); return { checked: true }; } },
  revenue_analyst: { name: "Revenue Analyst Agent", role: "Reviews clicks, commissions, reversals and spend, and proposes changes backed by enough data.", usesAi: false, tools: ["revenue.review", "revenue.summary"], input: none, run: async (use) => { const s = await use("revenue.summary"); return { proposals: await use("revenue.review"), summary: `${s.clicks} clicks, ${s.conversions} conversions, ${money(s.earned_cents, s.currency)} approved commission in 28 days` }; } },
  compliance: { name: "Compliance Agent", role: "Re-checks published pages against current claim and disclosure rules, and requests publication of content that passed.", usesAi: false, tools: ["content.published", "content.ready", "content.publish", "proposals.create"], input: none, run: async (use) => {
    let bad = 0; for (const c of await use("content.published")) { const r = complianceCheck(c.body_md, c.ps ?? []); if (r.status === "fail") { bad++; await use("proposals.create", { kind: "compliance", type: "content", id: c.id, title: `Fix a compliance problem in "${c.title}"`, why: r.issues[0].message, evidence: r, level: "rule", priority: 98 }); } }
    const ready = await use("content.ready"), done = []; for (const c of ready) done.push({ title: c.title, state: (await use("content.publish", { contentId: c.id, title: c.title, revision: c.revision })).state });
    return { problems: bad, submitted: done }; } },
  supervisor: { name: "System Supervisor Agent", role: "Detects repeated failures and stalled runs, pauses failing agents and settles conflicting proposals.", usesAi: false, tools: ["system.failures", "agents.pause", "proposals.resolve", "proposals.create"], input: none, run: async (use) => {
    const f = await use("system.failures"); for (const a of f.agents) if (a.agent !== "supervisor") await use("agents.pause", { agent: a.agent, reason: `It failed ${a.failures} times in 24 hours. Review the runs, then resume it.` });
    if (f.approvals) await use("proposals.create", { kind: "approvals_waiting", type: "workspace", id: null, title: `${f.approvals} approval${f.approvals > 1 ? "s have" : " has"} waited over two days`, why: "Work is paused until someone decides.", evidence: { count: f.approvals }, level: "rule", priority: 82 });
    return { paused: f.agents.map((a: any) => a.agent), stalledRuns: f.stuck.length, failedJobs: f.jobs, superseded: await use("proposals.resolve") }; } },
};

export async function runAgent(ws: string, key: string, rawInput: unknown, workflowRunId?: string) {
  const a = AGENTS[key]; if (!a) throw new PermanentError(`Unknown agent "${key}"`);
  const parsed = a.input.safeParse(rawInput ?? {}); if (!parsed.success) throw new PermanentError(`${a.name}: ${parsed.error.issues[0].path.join(".")} ${parsed.error.issues[0].message}`);
  const [row] = await tenant(ws, async (tx) => {
    const stop = await stopReason(tx, ws), [s] = await tx`select paused from agent_settings where agent = ${key}`;
    if (stop) throw new PolicyError(stop); if (s?.paused) throw new PolicyError(`The ${a.name} is paused`);
    return tx`insert into agent_runs (workspace_id, agent, input, workflow_run_id) values (${ws}, ${key}, ${json(tx, parsed.data)}, ${workflowRunId ?? null}) returning id`;
  });
  const calls: object[] = [], c: ToolCtx = { ws, agent: key, actor: `agent:${key}` };
  try {
    // All tool effects commit together, so a failed run leaves nothing half-done and can be retried.
    const output = await tenant(ws, async (tx) => {
      const use: Use = async (name, ...args) => {
        if (!a.tools.includes(name)) throw new PolicyError(`${a.name} is not allowed to use ${name}`);
        const t0 = Date.now(), res = await (TOOLS[name] as any)(tx, c, args[0]); calls.push({ tool: name, args: args[0] ?? {}, ms: Date.now() - t0 }); return res;
      };
      const out = JSON.parse(JSON.stringify(await a.run!(use, parsed.data)));
      await tx`update agent_runs set status = 'succeeded', output = ${json(tx, out)}, tool_calls = ${json(tx, calls)}, finished_at = now() where id = ${row.id}`;
      return out;
    });
    return { runId: row.id as string, output };
  } catch (e) {
    await tenant(ws, (tx) => tx`update agent_runs set status = ${e instanceof PolicyError ? "blocked" : "failed"}, error = ${messageOf(e)}, tool_calls = ${json(tx, calls)}, finished_at = now() where id = ${row.id}`);
    throw e;
  }
}
