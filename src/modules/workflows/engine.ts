import { randomUUID } from "node:crypto";
import { json, system, tenant, type Tx } from "@/core/db";
import { AmbiguousError, PermanentError, UserError, messageOf } from "@/core/errors";
import { request } from "@/core/http";
import { audit, checkLimit, notify } from "@/core/platform";
import { ACTIONS, decide, requestApproval, stopReason, type Action } from "@/core/policy";
import { enqueue, type Job } from "@/core/queue";
import { perform } from "../actions";
import { runAgent } from "../agents";
import { compare, fill, fillJson, nextCron, validate, type Definition, type WfNode } from "./schema";

const MAX_DEPTH = 5;
const FINISHED = ["succeeded", "failed", "skipped"];

export async function saveWorkflow(tx: Tx, ws: string, actor: string, i: { id?: string; name: string; description?: string; definition: unknown }) {
  const v = validate(i.definition); if (!v.ok) throw new UserError(v.problems.map((p) => p.message).join(". "));
  if (!i.name.trim()) throw new UserError("Name the workflow.");
  let id = i.id, version = 1;
  if (id) {
    const [w] = await tx`update workflows set name = ${i.name.trim()}, description = ${i.description ?? ""}, definition = ${json(tx, v.def)}, version = version + 1, updated_at = now() where id = ${id} returning version`;
    if (!w) throw new UserError("Workflow not found", 404); version = w.version;
  } else {
    await checkLimit(tx, ws, "workflows");
    const [w] = await tx`insert into workflows (workspace_id, name, description, definition) values (${ws}, ${i.name.trim()}, ${i.description ?? ""}, ${json(tx, v.def)}) on conflict do nothing returning id`;
    if (!w) throw new UserError("A workflow with that name already exists."); id = w.id as string;
  }
  await tx`insert into workflow_versions (workspace_id, workflow_id, version, definition, author) values (${ws}, ${id!}, ${version}, ${json(tx, v.def)}, ${actor})`;
  await audit(tx, ws, actor, "workflow.save", id, { version }); return { id: id!, version };
}

/** Starts a run pinned to the current version. With a dedupe key, repeated triggers create one run. */
export async function startRun(tx: Tx, ws: string, workflowId: string, trigger: string, input: object = {}, o: { dedupe?: string; parent?: { runId: string; nodeId: string; depth: number } } = {}) {
  const [w] = await tx`select * from workflows where id = ${workflowId}`; if (!w) throw new PermanentError("Workflow not found");
  const stop = await stopReason(tx, ws); if (stop) throw new UserError(stop);
  const depth = o.parent ? o.parent.depth + 1 : 0; if (depth > MAX_DEPTH) throw new PermanentError(`Workflows can nest ${MAX_DEPTH} levels deep`);
  const [r] = await tx`insert into workflow_runs (workspace_id, workflow_id, version, definition, trigger, input, depth, parent_run_id, parent_node_id, dedupe_key)
    values (${ws}, ${workflowId}, ${w.version}, ${json(tx, w.definition)}, ${trigger}, ${json(tx, input)}, ${depth}, ${o.parent?.runId ?? null}, ${o.parent?.nodeId ?? null}, ${o.dedupe ?? null})
    on conflict (workflow_id, dedupe_key) where dedupe_key is not null do nothing returning id`;
  if (!r) return null;
  const def = w.definition as Definition;
  await tx`insert into workflow_steps ${tx(def.nodes.map((n) => ({ workspace_id: ws, run_id: r.id, node_id: n.id, status: n.type === "trigger" ? "succeeded" : "pending", output: n.type === "trigger" ? (json(tx, input) as any) : null, started_at: n.type === "trigger" ? new Date() : null, finished_at: n.type === "trigger" ? new Date() : null })))}`;
  await progress(tx, ws, r.id); return r.id as string;
}
const queueStep = (tx: Tx, ws: string, runId: string, n: WfNode, o: { at?: Date; tag?: string } = {}) =>
  enqueue(tx, ws, "workflow.step", { runId, nodeId: n.id }, { dedupe: `step:${runId}:${n.id}:${o.tag ?? "0"}`, runAfter: o.at, maxAttempts: (n.retries ?? 2) + 1, priority: 60 });

/** Moves a run forward. Always called under the run's row lock, in the transaction that finished a step. */
async function progress(tx: Tx, ws: string, runId: string) {
  const [run] = await tx`select * from workflow_runs where id = ${runId} for update`; if (!run || !["running", "waiting"].includes(run.status)) return;
  const def = run.definition as Definition, steps = new Map((await tx`select node_id, status, branch from workflow_steps where run_id = ${runId}`).map((s) => [s.node_id as string, { status: s.status as string, branch: s.branch as string | null }]));
  for (let changed = true; changed;) {
    changed = false;
    for (const n of def.nodes) {
      if (steps.get(n.id)!.status !== "pending") continue;
      const inbound = def.edges.filter((e) => e.target === n.id); if (!inbound.every((e) => FINISHED.includes(steps.get(e.source)!.status))) continue;
      const taken = inbound.some((e) => { const s = steps.get(e.source)!; return s.status === "succeeded" ? e.handle === (s.branch ?? "out") : s.status === "failed" && e.handle === "error"; });
      const st = taken ? "queued" : "skipped"; steps.get(n.id)!.status = st; changed = true;
      await tx`update workflow_steps set status = ${st}, finished_at = ${taken ? null : new Date()} where run_id = ${runId} and node_id = ${n.id}`;
      if (taken) await queueStep(tx, ws, runId, n);
    }
  }
  const all = [...steps.entries()], live = all.filter(([, s]) => !FINISHED.includes(s.status));
  if (live.length) { await tx`update workflow_runs set status = ${live.every(([, s]) => s.status === "waiting" || s.status === "pending") ? "waiting" : "running"} where id = ${runId}`; return; }
  // A failure is handled only if the workflow has an error path leading out of that node.
  const bad = all.find(([id, s]) => s.status === "failed" && !def.edges.some((e) => e.source === id && e.handle === "error"));
  await finishRun(tx, ws, run, bad ? "failed" : "succeeded", bad ? `${def.nodes.find((n) => n.id === bad[0])!.name} failed` : null);
}
async function finishRun(tx: Tx, ws: string, run: any, status: "failed" | "succeeded" | "canceled", error: string | null) {
  await tx`update workflow_runs set status = ${status}, error = ${error}, finished_at = now() where id = ${run.id}`;
  if (status === "failed") await notify(tx, ws, { level: "warning", title: "A workflow run failed", body: error ?? "", href: `/app/workflows/${run.workflow_id}?run=${run.id}` });
  if (run.parent_run_id) await enqueue(tx, ws, "workflow.child_done", { runId: run.parent_run_id, nodeId: run.parent_node_id, childId: run.id, status }, { dedupe: `child:${run.id}`, priority: 70 });
}
async function finishStep(tx: Tx, ws: string, runId: string, nodeId: string, r: { status: "succeeded" | "failed"; output?: unknown; branch?: string | null; error?: string }) {
  await tx`select 1 from workflow_runs where id = ${runId} for update`;
  const done = await tx`update workflow_steps set status = ${r.status}, output = ${json(tx, r.output ?? null)}, branch = ${r.branch ?? null}, error = ${r.error ?? null}, finished_at = now() where run_id = ${runId} and node_id = ${nodeId} and status in ('queued','running','waiting') returning 1`;
  if (done.length) await progress(tx, ws, runId);
}
type Result = { output?: unknown; branch?: string } | "wait";

export async function runStep(job: Job) {
  const ws = job.workspace_id, { runId, nodeId } = job.payload as { runId: string; nodeId: string };
  const s = await tenant(ws, async (tx) => {
    const [run] = await tx`select * from workflow_runs where id = ${runId} for update`; if (!run) return null;
    // A paused run leaves its steps queued; resuming enqueues them again.
    if (!["running", "waiting"].includes(run.status)) return null;
    const [st] = await tx`select * from workflow_steps where run_id = ${runId} and node_id = ${nodeId}`; if (!["queued", "running"].includes(st.status)) return null;
    const n = (run.definition as Definition).nodes.find((x) => x.id === nodeId)!, outs = await tx`select node_id, output from workflow_steps where run_id = ${runId} and status = 'succeeded'`;
    const scope = { input: run.input, run: { id: runId }, steps: Object.fromEntries(outs.map((o) => [o.node_id, o.output])) };
    await tx`update workflow_steps set status = 'running', attempt = attempt + 1, started_at = coalesce(started_at, now()), error = null where run_id = ${runId} and node_id = ${nodeId}`;
    await tx`update workflow_runs set status = 'running' where id = ${runId}`; return { run, st, n, scope };
  });
  if (!s) return { skipped: true };
  try {
    const r = await execute(ws, s.run, s.n, s.st, s.scope);
    if (r !== "wait" && r) await tenant(ws, (tx) => finishStep(tx, ws, runId, nodeId, { status: "succeeded", ...r }));
    return { node: nodeId };
  } catch (e) {
    await tenant(ws, (tx) => tx`update workflow_steps set error = ${messageOf(e)}, status = 'queued', log = log || ${json(tx, [{ at: new Date(), attempt: s.st.attempt + 1, error: messageOf(e) }])} where run_id = ${runId} and node_id = ${nodeId} and status = 'running'`);
    throw e;
  }
}
/** Called by the queue when a step has no attempts left. */
export const stepDead = (job: Job, error: string) => tenant(job.workspace_id, (tx) => finishStep(tx, job.workspace_id, job.payload.runId, job.payload.nodeId, { status: "failed", error }));

const wait = (tx: Tx, runId: string, n: WfNode) => tx`update workflow_steps set status = 'waiting' where run_id = ${runId} and node_id = ${n.id}`;
/**
 * Runs one node. Nodes that only touch the database finish the step in the same transaction, which makes them
 * exactly-once. They return null after finishing themselves.
 */
async function execute(ws: string, run: any, n: WfNode, st: any, scope: object): Promise<Result | null> {
  const c = n.config, actor = `workflow:${run.workflow_id}`, once = (f: (tx: Tx) => Promise<{ output?: unknown; branch?: string } | "wait">) => tenant(ws, async (tx) => {
    const r = await f(tx); if (r === "wait") { await wait(tx, run.id, n); await tx`select 1 from workflow_runs where id = ${run.id} for update`; await progress(tx, ws, run.id); } else await finishStep(tx, ws, run.id, n.id, { status: "succeeded", ...r }); return null; });
  switch (n.type) {
    case "agent": return { output: (await runAgent(ws, c.agent, fillJson(c.input, scope), run.id)).output };
    case "condition": return { output: { value: fill(c.left, scope) ?? null }, branch: compare(fill(c.left, scope), c.op, fill(c.right, scope)) ? "true" : "false" };
    case "transform": return { output: fillJson(c.fields, scope) };
    case "list": {
      const src = fill(c.source, scope); if (!Array.isArray(src)) throw new PermanentError("The source is not a list");
      const get = (o: any, k: string) => k.split(".").reduce((x, y) => x?.[y], o); let items = c.field ? src.filter((x) => compare(get(x, c.field), c.op, fill(c.value, scope))) : [...src];
      if (c.sortBy) { const desc = c.sortBy.startsWith("-"), k = c.sortBy.replace(/^-/, ""); items.sort((a, b) => { const x = get(a, k), y = get(b, k); return (x > y ? 1 : x < y ? -1 : 0) * (desc ? -1 : 1); }); }
      items = items.slice(0, c.limit); return { output: { items, count: items.length, first: items[0] ?? null } };
    }
    case "delay": return once(async (tx) => { const at = new Date(Date.now() + c.minutes * 60e3); await enqueue(tx, ws, "workflow.wake", { runId: run.id, nodeId: n.id }, { runAfter: at, dedupe: `wake:${run.id}:${n.id}` }); return "wait"; });
    case "data": return once(async (tx) => {
      if (c.op === "remember") { await tx`insert into agent_memory (workspace_id, agent, key, value) values (${ws}, ${`workflow:${run.workflow_id}`}, ${fill(c.key, scope)}, ${json(tx, fill(c.value, scope))}) on conflict (workspace_id, agent, key) do update set value = excluded.value, updated_at = now()`; return { output: { saved: true } }; }
      if (c.op === "recall") { const [m] = await tx`select value from agent_memory where agent = ${`workflow:${run.workflow_id}`} and key = ${fill(c.key, scope)}`; return { output: { value: m?.value ?? null } }; }
      const Q: Record<string, [string[], string | null]> = { products: [["id", "name", "category", "price_cents", "available"], null], niches: [["id", "name", "category", "score", "confidence", "status"], "status"], sites: [["id", "name", "slug", "status", "niche_id"], "status"], contents: [["id", "title", "kind", "stage", "site_id"], "stage"], proposals: [["id", "title", "kind", "priority", "status"], "status"], conversions: [["id", "network", "status", "commission_cents", "currency", "is_test"], "status"] };
      const [cols, stat] = Q[c.entity], v = fill(c.status, scope), where = stat && v ? tx`where ${tx(stat)} = ${v}` : tx``;
      if (c.op === "count") return { output: { count: (await tx`select count(*)::int as n from ${tx(c.entity)} ${where}`)[0].n } };
      const items = await tx`select ${tx(cols)} from ${tx(c.entity)} ${where} ${c.entity === "niches" ? tx`order by score desc nulls last` : tx``} limit ${c.limit}`; return { output: { items, count: items.length, first: items[0] ?? null } };
    });
    case "notify": return once(async (tx) => { await notify(tx, ws, { level: c.level, title: String(fill(c.title, scope)), body: String(fill(c.body, scope) ?? "") }); return { output: { sent: true } }; });
    case "approval": return once(async (tx) => { await requestApproval(tx, ws, { action: "workflow.approval", title: String(fill(c.title, scope)), risk: c.risk, reason: "A workflow is waiting for this decision", by: actor, runId: run.id, nodeId: n.id, dedupe: `run:${run.id}:${n.id}` }); return "wait"; });
    case "publish": return once(async (tx) => {
      const id = String(fill(c.id, scope) ?? ""), key = ({ "content.publish": "contentId", "site.deploy": "siteId", "social.post": "postId" } as Record<string, string>)[c.action], payload = { [key]: id };
      if (st.input?.approved) return { output: await perform(tx, ws, st.input.by, c.action, payload) };
      const d = await decide(tx, ws, c.action as Action); if (d.verdict === "deny") throw new PermanentError(d.reason);
      if (d.verdict === "approval") { await requestApproval(tx, ws, { action: c.action, title: `${n.name} (${ACTIONS[c.action as Action].label.toLowerCase()})`, risk: ACTIONS[c.action as Action].risk, reason: d.reason, payload, by: actor, runId: run.id, nodeId: n.id, dedupe: `run:${run.id}:${n.id}` }); return "wait"; }
      return { output: await perform(tx, ws, actor, c.action, payload) };
    });
    case "http": {
      const write = c.method !== "GET", url = String(fill(c.url, scope));
      if (write && !st.input?.approved) {
        const d = await tenant(ws, (tx) => decide(tx, ws, "http.write")); if (d.verdict === "deny") throw new PermanentError(d.reason);
        return once(async (tx) => { await requestApproval(tx, ws, { action: "http.write", title: `${c.method} ${url.slice(0, 200)}`, risk: "high", reason: d.reason, by: actor, runId: run.id, nodeId: n.id, dedupe: `run:${run.id}:${n.id}` }); return "wait"; });
      }
      // The marker commits before the request, so a retry after a crash can tell that a write may have happened.
      if (write) { const m = await tenant(ws, (tx) => tx`update workflow_steps set input = input || '{"sent":true}' where run_id = ${run.id} and node_id = ${n.id} and not coalesce((input->>'sent')::boolean, false) returning 1`); if (!m.length) throw new AmbiguousError("An earlier attempt may have reached the API, so it was not repeated"); }
      const r = await request(url, { method: c.method, headers: { ...fillJson(c.headers, scope), "idempotency-key": `${run.id}:${n.id}` }, body: write ? String(fill(c.body, scope) ?? "") : undefined, maxBytes: 1_000_000 });
      if (r.status >= 500 && !write) throw new Error(`The API returned ${r.status}`); if (r.status >= 400) throw new PermanentError(`The API returned ${r.status}: ${r.text.slice(0, 200)}`);
      let body: unknown = r.text; try { body = JSON.parse(r.text); } catch {} return { output: { status: r.status, body } };
    }
    case "subworkflow": return once(async (tx) => { await startRun(tx, ws, String(fill(c.workflowId, scope)), "workflow", fillJson(c.input, scope), { dedupe: `parent:${run.id}:${n.id}`, parent: { runId: run.id, nodeId: n.id, depth: run.depth } }); return "wait"; });
    default: throw new PermanentError(`Unsupported node type ${n.type}`);
  }
}

export async function resumeAfterApproval(job: Job) {
  const { runId, nodeId, approved, by } = job.payload, ws = job.workspace_id;
  await tenant(ws, async (tx) => {
    const [run] = await tx`select * from workflow_runs where id = ${runId} for update`, n = (run?.definition as Definition)?.nodes.find((x) => x.id === nodeId);
    if (!run || !n) return; if (run.status === "paused") throw new Error("The run is paused");
    if (n.type === "approval") return finishStep(tx, ws, runId, nodeId, { status: "succeeded", output: { approved, by }, branch: approved ? "approved" : "rejected" });
    if (!approved) return finishStep(tx, ws, runId, nodeId, { status: "failed", error: `Rejected by ${by}` });
    const r = await tx`update workflow_steps set status = 'queued', input = ${json(tx, { approved: true, by })} where run_id = ${runId} and node_id = ${nodeId} and status = 'waiting' returning 1`;
    if (r.length) { await tx`update workflow_runs set status = 'running' where id = ${runId}`; await queueStep(tx, ws, runId, n, { tag: "approved" }); }
  });
}
export const wake = (job: Job) => tenant(job.workspace_id, async (tx) => { const [r] = await tx`select status from workflow_runs where id = ${job.payload.runId}`; if (r?.status === "paused") throw new Error("The run is paused"); await finishStep(tx, job.workspace_id, job.payload.runId, job.payload.nodeId, { status: "succeeded", output: { waited: true } }); });
export const childDone = (job: Job) => tenant(job.workspace_id, async (tx) => {
  const { runId, nodeId, childId, status } = job.payload; const outs = await tx`select node_id, output from workflow_steps where run_id = ${childId} and status = 'succeeded'`;
  await finishStep(tx, job.workspace_id, runId, nodeId, status === "succeeded" ? { status: "succeeded", output: { runId: childId, steps: Object.fromEntries(outs.map((o) => [o.node_id, o.output])) } } : { status: "failed", error: `The nested workflow ${status}` });
});

export async function controlRun(tx: Tx, ws: string, actor: string, runId: string, op: "pause" | "resume" | "cancel") {
  const [run] = await tx`select * from workflow_runs where id = ${runId} for update`; if (!run) throw new UserError("Run not found", 404);
  if (op === "pause") { if (!["running", "waiting"].includes(run.status)) throw new UserError("Only an active run can be paused."); await tx`update workflow_runs set status = 'paused' where id = ${runId}`; }
  if (op === "resume") {
    if (run.status !== "paused") throw new UserError("This run is not paused."); await tx`update workflow_runs set status = 'running' where id = ${runId}`;
    const def = run.definition as Definition; for (const s of await tx`select node_id from workflow_steps where run_id = ${runId} and status = 'queued'`) await queueStep(tx, ws, runId, def.nodes.find((n) => n.id === s.node_id)!, { tag: `resume-${randomUUID()}` });
    await progress(tx, ws, runId);
  }
  if (op === "cancel") {
    if (["succeeded", "failed", "canceled"].includes(run.status)) throw new UserError("This run has finished.");
    await tx`update workflow_steps set status = 'skipped', finished_at = now() where run_id = ${runId} and status in ('pending','queued','waiting')`; await tx`update approvals set status = 'expired' where run_id = ${runId} and status = 'pending'`; await finishRun(tx, ws, run, "canceled", `Canceled by ${actor}`);
  }
  await audit(tx, ws, actor, `run.${op}`, runId);
}

/** Starts scheduled workflows that are due. The slot time is the dedupe key, so parallel workers start each slot once. */
export async function runSchedules(now = new Date()) {
  const due = await system()`select id, workspace_id, definition, coalesce(last_scheduled_for, updated_at) as since from workflows where enabled and definition @> '{"nodes":[{"type":"trigger","config":{"mode":"schedule"}}]}'`; let started = 0;
  for (const w of due) {
    const cron = (w.definition as Definition).nodes.find((n) => n.type === "trigger")!.config.cron; let slot = nextCron(cron, w.since); if (slot > now) continue;
    // After downtime, run the latest missed slot once instead of replaying all of them.
    for (let i = 0, nx = nextCron(cron, slot); nx <= now && i < 20_000; nx = nextCron(cron, nx), i++) slot = nx;
    await tenant(w.workspace_id, async (tx) => { if (await stopReason(tx, w.workspace_id)) return; if (await startRun(tx, w.workspace_id, w.id, "schedule", { scheduledFor: slot }, { dedupe: `cron:${slot.toISOString()}` })) started++; await tx`update workflows set last_scheduled_for = ${slot} where id = ${w.id}`; });
  }
  return started;
}
/** Delivers outbox events to workflows that listen for them. Runs are keyed by event id, so redelivery is harmless. */
export async function deliverEvents(limit = 200) {
  const evs = await system()`select * from events where processed_at is null order by id limit ${limit}`;
  for (const e of evs) {
    await tenant(e.workspace_id, async (tx) => {
      if (!(await stopReason(tx, e.workspace_id))) for (const w of await tx`select id, name, (select count(*) from workflow_runs r where r.workflow_id = workflows.id and r.started_at > now() - interval '1 hour')::int as recent from workflows where enabled and definition @> ${json(tx, { nodes: [{ type: "trigger", config: { mode: "event", event: e.name } }] })}`)
        // A workflow whose own actions raise the event it listens for would otherwise run for ever.
        if (w.recent >= 60) { await tx`update workflows set enabled = false where id = ${w.id}`; await notify(tx, e.workspace_id, { level: "critical", title: `"${w.name}" was turned off`, body: "It started 60 times in an hour, which usually means it triggers itself.", href: `/app/workflows/${w.id}` }); }
        else await startRun(tx, e.workspace_id, w.id, e.name, e.payload, { dedupe: `event:${e.id}` });
      await tx`update events set processed_at = now() where id = ${e.id}`;
    });
  }
  return evs.length;
}
