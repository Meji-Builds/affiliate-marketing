import { randomUUID } from "node:crypto";
import { system, tenant, json, type Tx, type Sql } from "./db";
import { messageOf, PermanentError } from "./errors";
import { notify } from "./platform";

export type Job = { id: string; workspace_id: string; kind: string; payload: Record<string, any>; attempt: number; crashes: number; max_attempts: number; lease_token: string };
export type JobOptions = { priority?: number; runAfter?: Date; dedupe?: string; maxAttempts?: number; dependsOn?: string[] };
export type Handler = (job: Job) => Promise<unknown>;

const LEASE_SEC = 60;
const PER_WORKSPACE = 6;

/** Enqueue inside the caller's transaction, so work is never queued for a change that rolled back. */
export async function enqueue(tx: Sql, workspaceId: string, kind: string, payload: object = {}, o: JobOptions = {}) {
  const [row] = await tx`
    insert into jobs (workspace_id, kind, payload, priority, run_after, dedupe_key, max_attempts, depends_on)
    values (${workspaceId}, ${kind}, ${json(tx, payload)}, ${o.priority ?? 50}, ${o.runAfter ?? new Date()}, ${o.dedupe ?? null}, ${o.maxAttempts ?? 5}, ${o.dependsOn ?? []}::uuid[])
    on conflict (workspace_id, dedupe_key) where dedupe_key is not null do nothing returning id`;
  return row?.id as string | undefined;
}

/**
 * Leases runnable jobs. An expired lease (crashed worker) makes a job claimable again.
 * Waiting raises effective priority by one point a minute, so low-priority work is not starved,
 * and a per-workspace cap stops one tenant from occupying every worker.
 */
export async function claim(limit: number): Promise<Job[]> {
  const token = randomUUID();
  return system().begin(async (tx) => {
    const [flag] = await tx`select value from system_flags where key = 'global_stop'`;
    if (flag?.value === true) return [];
    const rows = await tx`
      with cand as (
        select j.id, j.workspace_id, j.priority + extract(epoch from now() - j.run_after) / 60 as eff
        from jobs j join workspaces w on w.id = j.workspace_id
        where w.stopped_at is null and j.run_after <= now()
          and (j.status = 'queued' or (j.status = 'running' and j.lease_until < now()))
          and not exists (select 1 from jobs d where d.id = any(j.depends_on) and d.status <> 'succeeded')
        order by eff desc limit ${limit * 5} for update of j skip locked
      ), ranked as (
        select id, eff, row_number() over (partition by workspace_id order by eff desc)
          + (select count(*) from jobs r where r.workspace_id = cand.workspace_id and r.status = 'running' and r.lease_until >= now()) as slot
        from cand
      )
      update jobs set status = 'running', attempt = attempt + case when jobs.status = 'running' then 0 else 1 end,
        crashes = crashes + case when jobs.status = 'running' then 1 else 0 end, lease_token = ${token}, lease_until = now() + ${LEASE_SEC + " seconds"}::interval
      where id in (select id from ranked where slot <= ${PER_WORKSPACE} order by eff desc limit ${limit})
      returning id, workspace_id, kind, payload, attempt, crashes, max_attempts, lease_token`;
    return rows as unknown as Job[];
  });
}

export const backoffMs = (attempt: number) => Math.min(3600_000, 2000 * 4 ** (attempt - 1)) * (0.8 + Math.random() * 0.4);

const MAX_CRASHES = 5;
export async function runJob(job: Job, handler: Handler | undefined, onDead?: (job: Job, error: string) => Promise<void>) {
  const sys = system();
  const beat = setInterval(() => {
    sys`update jobs set lease_until = now() + ${LEASE_SEC + " seconds"}::interval where id = ${job.id} and lease_token = ${job.lease_token} and status = 'running'`.catch(() => {});
  }, (LEASE_SEC / 3) * 1000);
  try {
    if (!handler) throw new PermanentError(`No handler for job kind "${job.kind}"`);
    // A job that kept crashing its worker reaches here past its limit: stop instead of looping.
    // Crashes are counted apart from failures, so a deploy or restart never uses up a job's retries.
    if (job.crashes > MAX_CRASHES) throw new PermanentError("Stopped: the worker crashed repeatedly while running this");
    const result = await handler(job);
    // The lease token fences out a worker that stalled past its lease and was replaced.
    await sys`update jobs set status = 'succeeded', finished_at = now(), lease_until = null, result = ${json(sys, result)} where id = ${job.id} and lease_token = ${job.lease_token}`;
    return "succeeded" as const;
  } catch (e) {
    const msg = messageOf(e), dead = e instanceof PermanentError || job.attempt >= job.max_attempts;
    const [row] = await sys`
      update jobs set status = ${dead ? "failed" : "queued"}, last_error = ${msg}, lease_until = null,
        finished_at = ${dead ? new Date() : null}, run_after = ${new Date(Date.now() + backoffMs(job.attempt))}
      where id = ${job.id} and lease_token = ${job.lease_token} returning id`;
    if (row && dead) {
      // Fail everything that was waiting on this job, rather than leaving it queued for ever.
      await sys`
        with recursive down as (select id from jobs where ${job.id}::uuid = any(depends_on) and status = 'queued'
          union select j.id from jobs j join down d on d.id = any(j.depends_on) where j.status = 'queued')
        update jobs set status = 'canceled', finished_at = now(), last_error = 'A job this depended on failed' where id in (select id from down)`;
      if (onDead) await onDead(job, msg);
      else await tenant(job.workspace_id, (tx: Tx) => notify(tx, job.workspace_id, { level: "warning", title: `Background task failed: ${job.kind}`, body: msg, href: "/app/health" }));
    }
    return dead ? ("failed" as const) : ("retrying" as const);
  } finally {
    clearInterval(beat);
  }
}
