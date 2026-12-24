import { json, system, tenant } from "@/core/db";
import { overview } from "./analytics";
import { sendPlatformEmail } from "./email";
import { money } from "./util";
import { env } from "@/core/env";

const iso = (t: number) => new Date(t).toISOString().slice(0, 10);
/** Builds the report for the last complete day or week, with the period before it for comparison. */
export async function buildReport(ws: string, period: "daily" | "weekly", now = new Date()) {
  const len = period === "daily" ? 1 : 7, today = Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate()), from = today - len * 864e5;
  const r = { from: iso(from), to: iso(today - 864e5) }, prev = { from: iso(from - len * 864e5), to: iso(from - 864e5) };
  const out = await tenant(ws, async (tx) => {
    const [w] = await tx`select name, currency from workspaces where id = ${ws}`, within = tx`>= ${r.from}::date and`, end = tx`< ${r.to}::date + 1`;
    const [n] = await tx`select (select count(*) from contents where published_at ${within} published_at ${end})::int as published, (select count(*) from releases where created_at ${within} created_at ${end})::int as deploys, (select count(*) from approvals where status = 'pending')::int as approvals,
      (select count(*) from agent_runs where started_at ${within} started_at ${end})::int as agent_runs, (select count(*) from agent_runs where status in ('failed','blocked') and started_at ${within} started_at ${end})::int as agent_failures, (select count(*) from workflow_runs where status = 'failed' and started_at ${within} started_at ${end})::int as failed_runs`;
    const data = { currency: w.currency, range: r, now: await overview(tx, w.currency, r), before: await overview(tx, w.currency, prev), ...n, proposals: await tx`select id, title, rationale, evidence_level from proposals where status = 'open' order by priority desc limit 5` };
    const [row] = await tx`insert into reports (workspace_id, period, starts_on, data) values (${ws}, ${period}, ${r.from}, ${json(tx, data)}) on conflict do nothing returning id`;
    return { row, data: data as any, name: w.name };
  });
  if (!out.row) return null;
  const d = out.data, [owner] = await system()`select u.email from memberships m join users u on u.id = m.user_id where m.workspace_id = ${ws} and m.role = 'owner' limit 1`;
  if (owner) await sendPlatformEmail(owner.email, `${out.name}: ${period} report, ${r.from}`, [`Approved commission: ${money(d.now.earned_cents, d.currency)} (previous period ${money(d.before.earned_cents, d.currency)})`, `Pending commission: ${money(d.now.pending_cents, d.currency)}`, `Visitors: ${d.now.visitors} (${d.before.visitors})`, `Affiliate clicks: ${d.now.clicks} (${d.before.clicks})`, `Costs: ${money(Math.round(d.now.cost_micros / 1e4), "USD")}`, `Waiting for approval: ${d.approvals}`, "", ...d.proposals.map((p: any) => `- ${p.title}`), "", `${env.appUrl}/app/reports`].join("\n"), ws);
  return out.row.id as string;
}
