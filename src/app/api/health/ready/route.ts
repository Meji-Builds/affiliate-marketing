import { system } from "@/core/db";
export const dynamic = "force-dynamic";
/** 503 when the database is unreachable. A missing worker is reported but does not take the web tier out of rotation. */
export async function GET() {
  try {
    const [r] = await system()`select (select count(*) from worker_heartbeats where beat_at > now() - interval '30 seconds')::int as workers, (select count(*) from schema_migrations)::int as migrations`;
    return Response.json({ status: r.workers ? "ok" : "degraded", database: "ok", worker: r.workers ? "ok" : "not running", migrations: r.migrations });
  } catch { return Response.json({ status: "down", database: "unreachable" }, { status: 503 }); }
}
