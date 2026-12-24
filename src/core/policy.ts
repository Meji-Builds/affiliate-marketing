import { type Sql, type Tx, json } from "./db";
import { PolicyError } from "./errors";
import { entitlements } from "./platform";

/**
 * Every consequential action automation can take. `autopilot: false` means a person must approve
 * it in every mode, whatever the workspace settings say.
 */
export const ACTIONS = {
  "catalog.check": { label: "Check links and catalog data", risk: "low", autopilot: true },
  "content.draft": { label: "Draft and review content", risk: "low", autopilot: true },
  "content.publish": { label: "Publish content that passed every check", risk: "medium", autopilot: true },
  "site.create": { label: "Create a draft website", risk: "medium", autopilot: true },
  "site.deploy": { label: "Deploy a website release", risk: "medium", autopilot: true },
  "social.post": { label: "Publish to a connected social channel", risk: "medium", autopilot: true },
  "newsletter.send": { label: "Send a newsletter to subscribers", risk: "high", autopilot: false },
  "http.write": { label: "Send data to an external API", risk: "high", autopilot: false },
} as const;
export type Action = keyof typeof ACTIONS;
export type Decision = { verdict: "allow" | "approval" | "deny"; reason: string };

export async function stopReason(sql: Sql, workspaceId: string): Promise<string | null> {
  const [r] = await sql`select w.stopped_at, w.stop_reason, (select value from system_flags where key = 'global_stop') as g from workspaces w where w.id = ${workspaceId}`;
  if (!r) return "Workspace not found";
  if (r.g === true) return "All automation is stopped by the platform operator";
  return r.stopped_at ? `Emergency stop is on${r.stop_reason ? `: ${r.stop_reason}` : ""}` : null;
}

/** Decides what automation may do. People acting directly are governed by role checks instead. */
export async function decide(sql: Sql, workspaceId: string, action: Action): Promise<Decision> {
  const stopped = await stopReason(sql, workspaceId);
  if (stopped) return { verdict: "deny", reason: stopped };
  const a = ACTIONS[action];
  const [w] = await sql`select automation_mode as mode, autopilot_actions as allowed from workspaces where id = ${workspaceId}`;
  if (w.mode === "manual") return a.risk === "low"
    ? { verdict: "allow", reason: "Low-risk internal action" }
    : { verdict: "deny", reason: `Manual mode: automation may not ${a.label.toLowerCase()}` };
  if (a.risk === "low") return { verdict: "allow", reason: "Low-risk internal action" };
  if (w.mode === "autopilot" && a.autopilot && w.allowed.includes(action)) {
    const { e } = await entitlements(sql, workspaceId);
    if (e.autopilot) return { verdict: "allow", reason: "Authorised in autopilot rules" };
    return { verdict: "approval", reason: "Autopilot is not included in the current plan" };
  }
  return { verdict: "approval", reason: a.autopilot ? "Assisted: a person approves this action" : "This action always needs a person's approval" };
}

export async function requestApproval(tx: Tx, workspaceId: string, a: { action: string; title: string; risk: string; reason: string; payload?: object; by: string; runId?: string; nodeId?: string; dedupe?: string }) {
  const [row] = await tx`
    insert into approvals (workspace_id, action, title, risk, reason, payload, requested_by, run_id, node_id, dedupe_key)
    values (${workspaceId}, ${a.action}, ${a.title.slice(0, 300)}, ${a.risk}, ${a.reason}, ${json(tx, a.payload ?? {})}, ${a.by}, ${a.runId ?? null}, ${a.nodeId ?? null}, ${a.dedupe ?? null})
    on conflict (workspace_id, dedupe_key) where status = 'pending' and dedupe_key is not null do nothing returning id`;
  if (row) await tx`insert into notifications (workspace_id, level, title, body, href) values (${workspaceId}, 'warning', ${"Approval needed: " + a.title.slice(0, 180)}, ${a.reason}, '/app/approvals')`;
  return row?.id as string | undefined;
}

/** Reserves worst-case spend before a paid call. Concurrent callers serialise on the workspace, so caps hold. */
export async function reserveAi(tx: Tx, workspaceId: string, agent: string, micros: number, meta: { provider: string; model: string; contentId?: string; siteId?: string }) {
  await tx`select pg_advisory_xact_lock(hashtextextended(${workspaceId + "ai"}, 0))`;
  const stopped = await stopReason(tx, workspaceId);
  if (stopped) throw new PolicyError(stopped);
  const [r] = await tx`
    select w.ai_budget_cents, coalesce(s.paused, false) as paused, coalesce(s.monthly_limit_cents, 500) as agent_cap,
      coalesce((select sum(amount_micros) from cost_ledger where kind = 'ai' and state <> 'released' and created_at >= date_trunc('month', now())), 0)::bigint as spent,
      coalesce((select sum(amount_micros) from cost_ledger where kind = 'ai' and agent = ${agent} and state <> 'released' and created_at >= date_trunc('month', now())), 0)::bigint as agent_spent
    from workspaces w left join agent_settings s on s.workspace_id = w.id and s.agent = ${agent} where w.id = ${workspaceId}`;
  if (r.paused) throw new PolicyError(`The ${agent} agent is paused`);
  const { e } = await entitlements(tx, workspaceId);
  if (e.ai_credits >= 0 && r.spent + micros > e.ai_credits * 10_000) throw new PolicyError(`This would pass the plan's ${e.ai_credits} AI credits for the month`);
  if (r.spent + micros > r.ai_budget_cents * 10_000) throw new PolicyError("This would pass the workspace's monthly AI budget");
  if (r.agent_spent + micros > r.agent_cap * 10_000) throw new PolicyError(`This would pass the ${agent} agent's monthly limit`);
  const [row] = await tx`
    insert into cost_ledger (workspace_id, kind, state, amount_micros, provider, model, agent, content_id, site_id, note)
    values (${workspaceId}, 'ai', 'reserved', ${Math.ceil(micros)}, ${meta.provider}, ${meta.model}, ${agent}, ${meta.contentId ?? null}, ${meta.siteId ?? null}, 'model call') returning id`;
  return row.id as string;
}
export async function settleAi(tx: Tx, id: string, micros: number, tokensIn: number, tokensOut: number) {
  await tx`update cost_ledger set state = 'settled', amount_micros = ${Math.ceil(micros)}, tokens_in = ${tokensIn}, tokens_out = ${tokensOut} where id = ${id}`;
}
