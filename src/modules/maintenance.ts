import { system, tenant } from "@/core/db";
import { PermanentError, messageOf } from "@/core/errors";
import { request } from "@/core/http";
import { notify } from "@/core/platform";
import { enqueue } from "@/core/queue";
import { publish } from "./content";
import { deploy } from "./sites";

/**
 * Checks where an affiliate link points with one HEAD request that does not follow redirects, at most weekly.
 * Following the chain would register false clicks with the network.
 */
export async function checkLink(ws: string, productId: string) {
  const p = await tenant(ws, async (tx) => (await tx`select name, affiliate_url from products where id = ${productId}`)[0]); if (!p) return null;
  let health = "ok", detail = "";
  try {
    const r = await request(p.affiliate_url, { method: "HEAD", maxRedirects: 0, timeoutMs: 10_000 }); detail = `HTTP ${r.status}`;
    if ([404, 410].includes(r.status) || r.status >= 500) health = "broken"; else if ([401, 403, 405, 429].includes(r.status)) health = "blocked";
  } catch (e) { health = e instanceof PermanentError ? "blocked" : "broken"; detail = messageOf(e); }
  await tenant(ws, async (tx) => {
    const [was] = await tx`select health from links where product_id = ${productId} order by checked_at desc nulls last limit 1`;
    await tx`update links set health = ${health}, health_detail = ${detail}, checked_at = now() where product_id = ${productId}`;
    if (health === "broken" && was && was.health !== "broken") await notify(tx, ws, { level: "critical", title: `Broken affiliate link: ${p.name}`, body: detail, href: "/app/links" });
  });
  return { health, detail };
}
/** Publishes content a person approved for a future time, and deploys each affected site once. */
export async function publishScheduled() {
  const due = await system()`select distinct c.workspace_id, c.site_id from contents c join workspaces w on w.id = c.workspace_id where c.stage = 'approval' and c.approved_revision = c.revision and c.scheduled_at <= now() and w.stopped_at is null and not coalesce((select value = 'true' from system_flags where key = 'global_stop'), false)`;
  for (const d of due) try {
    await tenant(d.workspace_id, async (tx) => { let n = 0; for (const c of await tx`select id from contents where site_id = ${d.site_id} and stage = 'approval' and approved_revision = revision and scheduled_at <= now() for update skip locked`) if (await publish(tx, d.workspace_id, c.id)) n++; if (n) await deploy(tx, d.workspace_id, "scheduler", d.site_id, "Scheduled publication"); });
  } catch (e) { await tenant(d.workspace_id, async (tx) => { await tx`update contents set scheduled_at = null, approved_revision = null where site_id = ${d.site_id} and stage = 'approval' and scheduled_at <= now()`; await notify(tx, d.workspace_id, { level: "critical", title: "Scheduled content was not published", body: messageOf(e), href: "/app/content" }); }); }
  return due.length;
}
/** Queues each workspace's daily work once per day, whichever worker gets here first. */
export async function queueDaily(now = new Date()) {
  const d = now.toISOString().slice(0, 10);
  for (const w of await system()`select w.id from workspaces w where w.stopped_at is null and not exists (select 1 from jobs j where j.workspace_id = w.id and j.dedupe_key = ${`daily:${d}`}) limit 500`) await tenant(w.id, async (tx) => {
    if (!(await enqueue(tx, w.id, "daily.marker", {}, { dedupe: `daily:${d}`, priority: 1 }))) return;
    await enqueue(tx, w.id, "report.build", { period: "daily" }, { dedupe: `report:daily:${d}`, priority: 30 });
    if (now.getUTCDay() === 1) await enqueue(tx, w.id, "report.build", { period: "weekly" }, { dedupe: `report:weekly:${d}`, priority: 30 });
    await enqueue(tx, w.id, "experiments.check", {}, { dedupe: `experiments:${d}`, priority: 30 });
    for (const i of await tx`select id from integrations where status = 'connected' and provider in ('awin','impact','search_console')`) await enqueue(tx, w.id, "integration.sync", { id: i.id }, { dedupe: `sync:${i.id}:${d}`, priority: 40 });
    for (const a of ["supervisor", "compliance"]) await enqueue(tx, w.id, "agent.run", { agent: a, input: {} }, { dedupe: `agent:${a}:${d}`, priority: 25, maxAttempts: 2 });
  });
}
/** Retention limits. Raw visit rows are kept for 13 months; revenue, audit and history rows are kept. */
export async function cleanup() {
  const s = system();
  await Promise.all([s`delete from api_requests where created_at < now() - interval '7 days'`, s`delete from sessions where expires_at < now()`, s`delete from auth_tokens where expires_at < now() - interval '7 days'`, s`delete from rate_limits where window_start < now() - interval '1 day'`, s`delete from jobs where status in ('succeeded','canceled') and finished_at < now() - interval '30 days'`, s`delete from events where processed_at < now() - interval '30 days'`, s`delete from pageviews where created_at < now() - interval '13 months'`, s`delete from web_vitals where created_at < now() - interval '90 days'`, s`delete from outbox_messages where created_at < now() - interval '30 days'`, s`delete from worker_heartbeats where beat_at < now() - interval '1 day'`]);
}
