import { system, tenant, json, type Tx, type Sql } from "./db";
import { UserError } from "./errors";

export async function audit(tx: Tx, workspaceId: string, actor: string, action: string, target?: string | null, detail: object = {}) {
  await tx`insert into audit_log (workspace_id, actor, action, target, detail) values (${workspaceId}, ${actor}, ${action}, ${target ?? null}, ${json(tx, detail)})`;
}
/** Transactional outbox: the event exists if and only if the surrounding change commits. */
export async function emit(tx: Tx, workspaceId: string, name: string, payload: object = {}) {
  await tx`insert into events (workspace_id, name, payload) values (${workspaceId}, ${name}, ${json(tx, payload)})`;
}
export async function notify(tx: Sql, workspaceId: string, n: { level?: "info" | "success" | "warning" | "critical"; title: string; body?: string; href?: string }) {
  await tx`insert into notifications (workspace_id, level, title, body, href) values (${workspaceId}, ${n.level ?? "info"}, ${n.title.slice(0, 200)}, ${(n.body ?? "").slice(0, 2000)}, ${n.href ?? null})`;
}

/** Fixed-window limiter shared by all instances through Postgres. */
export async function rateLimit(key: string, limit: number, windowSec: number) {
  const start = new Date(Math.floor(Date.now() / (windowSec * 1000)) * windowSec * 1000);
  const [{ count }] = await system()`
    insert into rate_limits (key, window_start) values (${key}, ${start})
    on conflict (key, window_start) do update set count = rate_limits.count + 1 returning count`;
  return { limited: count > limit, retryAfter: Math.max(1, Math.ceil((start.getTime() + windowSec * 1000 - Date.now()) / 1000)) };
}
export async function enforceRate(key: string, limit: number, windowSec: number) {
  const r = await rateLimit(key, limit, windowSec);
  if (r.limited) throw new UserError(`Too many attempts. Try again in ${r.retryAfter} seconds.`, 429);
}

export type Entitlements = {
  sites: number; content_per_month: number; ai_credits: number; members: number; workflows: number;
  api_access: boolean; white_label: boolean; custom_domains: boolean; autopilot: boolean;
};
const UNLIMITED: Entitlements = { sites: -1, content_per_month: -1, ai_credits: -1, members: -1, workflows: -1, api_access: true, white_label: true, custom_domains: true, autopilot: true };

export async function entitlements(tx: Sql, workspaceId: string): Promise<{ plan: string; planName: string; status: string; e: Entitlements }> {
  const [w] = await tx`
    select w.kind, s.status, s.plan_id, s.current_period_end, p.name, p.entitlements,
      (select entitlements from plans where id = 'free') as free,
      (select coalesce(sum(reward_credits), 0)::int from referrals where referrer_workspace_id = w.id and status = 'converted') as bonus
    from workspaces w left join subscriptions s on s.workspace_id = w.id left join plans p on p.id = s.plan_id
    where w.id = ${workspaceId}`;
  if (!w) throw new UserError("Workspace not found", 404);
  if (w.kind === "owner") return { plan: "owner", planName: "Owner", status: "active", e: UNLIMITED };
  // past_due keeps access for a 7 day grace period; a lapsed trial falls back to Free at once.
  const end = w.current_period_end ? new Date(w.current_period_end).getTime() : Infinity;
  const live = w.status === "active" ? end + 3 * 864e5 > Date.now() : w.status === "trialing" ? end > Date.now() : w.status === "past_due" && end + 7 * 864e5 > Date.now();
  if (live) return { plan: w.plan_id, planName: w.name, status: w.status, e: { ...w.entitlements, ai_credits: w.entitlements.ai_credits < 0 ? -1 : w.entitlements.ai_credits + w.bonus } };
  return { plan: "free", planName: "Free", status: w.status ?? "free", e: w.free };
}

const month = () => new Date().toISOString().slice(0, 8) + "01";
export async function usage(tx: Sql, workspaceId: string, metric: string) {
  const [r] = await tx`select used from usage_counters where workspace_id = ${workspaceId} and metric = ${metric} and period = ${month()}`;
  return (r?.used as number) ?? 0;
}
/** Atomically consumes monthly quota; throws without consuming when the plan limit would be passed. */
export async function consume(tx: Sql, workspaceId: string, metric: "content_per_month" | "ai_credits", n = 1) {
  const { e, planName } = await entitlements(tx, workspaceId);
  const limit = e[metric];
  const rows = await tx`
    insert into usage_counters (workspace_id, metric, period, used)
    select ${workspaceId}, ${metric}, ${month()}, ${n}::bigint where ${limit} < 0 or ${n} <= ${limit}
    on conflict (workspace_id, metric, period) do update set used = usage_counters.used + ${n}
      where ${limit} < 0 or usage_counters.used + ${n} <= ${limit} returning used`;
  if (!rows.length) throw new UserError(`Your ${planName} plan allows ${limit} ${metric === "ai_credits" ? "AI credits" : "content items"} a month. Upgrade to continue.`, 402);
}
/** Serialises "count, then insert" for resources with a plan limit. */
export async function checkLimit(tx: Tx, workspaceId: string, metric: "sites" | "workflows") {
  await tx`select pg_advisory_xact_lock(hashtextextended(${workspaceId + metric}, 0))`;
  const { e, planName } = await entitlements(tx, workspaceId);
  const [{ n }] = await tx`select count(*)::int as n from ${tx(metric)}`;
  if (e[metric] >= 0 && n >= e[metric]) throw new UserError(`Your ${planName} plan includes ${e[metric]} ${metric}. Upgrade to add more.`, 402);
}
export { tenant };
