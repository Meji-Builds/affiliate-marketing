import { randomUUID } from "node:crypto";
import { system, tenant } from "@/core/db";
import { claim, runJob, type Handler, type Job } from "@/core/queue";
import { messageOf } from "@/core/errors";
import { span } from "@/core/telemetry";
import { runAgent } from "@/modules/agents";
import { advance } from "@/modules/content";
import { sendPost, syncIntegration } from "@/modules/distribution";
import { checkExperiments } from "@/modules/experiments";
import { checkLink, cleanup, publishScheduled, queueDaily } from "@/modules/maintenance";
import { buildReport } from "@/modules/reports";
import { childDone, deliverEvents, resumeAfterApproval, runSchedules, runStep, stepDead, wake } from "@/modules/workflows/engine";

export const HANDLERS: Record<string, Handler> = {
  "content.advance": async (j) => { for (let i = 0; i < 10; i++) { const r = await advance(j.workspace_id, j.payload.contentId); if (!r.next) return { stage: r.stage }; } },
  "post.send": (j) => sendPost(j.workspace_id, j.payload.postId),
  "link.check": (j) => checkLink(j.workspace_id, j.payload.productId),
  "integration.sync": (j) => syncIntegration(j.workspace_id, j.payload.id),
  "report.build": (j) => buildReport(j.workspace_id, j.payload.period),
  "experiments.check": (j) => tenant(j.workspace_id, (tx) => checkExperiments(tx, j.workspace_id)),
  "agent.run": (j) => runAgent(j.workspace_id, j.payload.agent, j.payload.input),
  "workflow.step": runStep, "workflow.resume": resumeAfterApproval, "workflow.wake": wake, "workflow.child_done": childDone,
  "daily.marker": async () => ({}),
};
const dead = async (j: Job, error: string) => {
  if (j.kind === "workflow.step") return stepDead(j, error);
  await tenant(j.workspace_id, async (tx) => {
    if (j.kind === "content.advance") await tx`update contents set stage = 'failed', checks = checks || jsonb_build_object('pipeline', jsonb_build_object('status', 'fail', 'at', now(), 'issues', jsonb_build_array(jsonb_build_object('level', 'error', 'message', ${error}::text)))) where id = ${j.payload.contentId} and stage not in ('approval','published')`;
    await tx`insert into notifications (workspace_id, level, title, body, href) values (${j.workspace_id}, 'warning', ${`Background task failed: ${j.kind}`}, ${error}, ${j.kind === "content.advance" ? `/app/content/${j.payload.contentId}` : "/app/health"})`;
  });
};
export const execute = (j: Job) => span(`job ${j.kind}`, { "job.id": j.id, "job.attempt": j.attempt, "workspace.id": j.workspace_id }, () => runJob(j, HANDLERS[j.kind], dead));

/** Runs due work until the queue is empty. Used by tests and one-off operations. */
export async function drain(max = 500) {
  let n = 0; for (;;) { await deliverEvents(); const jobs = await claim(10); if (!jobs.length) return n; await Promise.all(jobs.map(execute)); if ((n += jobs.length) > max) throw new Error("drain did not settle"); }
}
const log = (level: string, msg: string, o: object = {}) => console.log(JSON.stringify({ t: new Date().toISOString(), level, msg, ...o }));

export function startWorker(concurrency = Number(process.env.WORKER_CONCURRENCY ?? 8)) {
  const id = randomUUID(); let stop = false; const active = new Set<Promise<unknown>>(); let lastSlow = 0; const poll = Math.max(100, Number(process.env.WORKER_POLL_MS) || 500);
  const guard = async (name: string, f: () => Promise<unknown>) => { try { await f(); } catch (e) { log("error", `${name} failed`, { error: messageOf(e) }); } };
  const jobsLoop = (async () => {
    while (!stop) {
      let got = 0;
      await guard("claim", async () => { const jobs = await claim(concurrency - active.size); got = jobs.length; for (const j of jobs) { const t = Date.now(), p = execute(j).then((r) => log(r === "succeeded" ? "info" : "warn", "job", { id: j.id, kind: j.kind, workspace: j.workspace_id, attempt: j.attempt, result: r, ms: Date.now() - t })).catch((e) => log("error", "job crashed", { id: j.id, error: messageOf(e) })).finally(() => active.delete(p)); active.add(p); } });
      if (active.size >= concurrency) await Promise.race(active); // A finished job may free a workspace's slot or unblock a dependent job, so look again at once.
      else if (!got) { let t!: NodeJS.Timeout; await Promise.race([...active, new Promise((r) => { t = setTimeout(r, poll); })]); clearTimeout(t); }
    }
  })();
  const tickLoop = (async () => {
    while (!stop) {
      await guard("heartbeat", () => system()`insert into worker_heartbeats (worker_id) values (${id}) on conflict (worker_id) do update set beat_at = now()`);
      await guard("events", () => deliverEvents()); await guard("schedules", () => runSchedules()); await guard("publish", publishScheduled);
      if (Date.now() - lastSlow > 600_000) { lastSlow = Date.now(); await guard("daily", () => queueDaily()); await guard("cleanup", cleanup); }
      for (let i = 0; i < 4 && !stop; i++) await new Promise((r) => setTimeout(r, poll));
    }
  })();
  log("info", "worker started", { id, concurrency });
  return async () => { stop = true; await Promise.all([jobsLoop, tickLoop]); await Promise.allSettled(active); await system()`delete from worker_heartbeats where worker_id = ${id}`; log("info", "worker stopped", { id }); };
}

