import { randomBytes } from "node:crypto";
import http from "node:http";
import type { AddressInfo } from "node:net";
import postgres from "postgres";
import { afterAll, beforeAll } from "vitest";
import { closeDb, system, tenant, type Tx } from "@/core/db";
import { register, resolveSession, createSession, type Ctx } from "@/modules/auth";
import { importCatalog, importKeywords } from "@/modules/catalog";
import { createNiche } from "@/modules/opportunities";
import { createSite } from "@/modules/sites";
import { ADMIN } from "./global-setup";

export function useDatabase() {
  beforeAll(async () => {
    const name = `aos_test_${randomBytes(5).toString("hex")}`, sql = postgres(ADMIN, { max: 1 });
    // Cloning needs exclusive use of the template, so files take turns.
    await sql`select pg_advisory_lock(99)`; await sql.unsafe(`create database ${name} template aos_test_template`); await sql.end();
    const u = new URL(ADMIN); u.pathname = `/${name}`; process.env.DATABASE_SYSTEM_URL = u.href; u.username = "affiliateos_app"; u.password = process.env.APP_DB_PASSWORD ?? "devpass"; process.env.DATABASE_URL = u.href;
  });
  afterAll(closeDb);
}
let n = 0;
export async function account(o: { plan?: string; kind?: "owner" | "saas"; mode?: string; ref?: string } = {}): Promise<Ctx> {
  const id = await register({ email: `u${++n}-${randomBytes(3).toString("hex")}@example.test`, name: `User ${n}`, password: "correct horse battery", workspace: `Workspace ${n}`, ref: o.ref, ip: `t${n}` });
  const c = (await resolveSession((await createSession(id)).token))!;
  await system()`update workspaces set kind = ${o.kind ?? "saas"}, automation_mode = ${o.mode ?? "assisted"} where id = ${c.workspaceId}`;
  if (o.plan) await system()`update subscriptions set plan_id = ${o.plan}, status = 'active', provider = 'test', current_period_end = now() + interval '30 days' where workspace_id = ${c.workspaceId}`;
  return c;
}
export const CATALOG = `network,program,commission_type,commission,recurring,cookie_days,redirect_allowed,subid_param,reversal_rate,name,affiliate_url,category,description,price,price_period,price_per_seat,free_plan,max_seats,features,strengths,limitations,platforms,rating,rating_count,rating_source,source_url
independent,Taskly,percent,20,yes,60,yes,subid,5%,Taskly,https://taskly.example/?ref=1,Project management,Boards and lists for small teams.,8,month,yes,yes,,Boards|Time tracking|Guest access,Quick to set up|Clear pricing,No Gantt view|Reports are basic,Web|iOS|Android,4.5,1200,Example Reviews,https://taskly.example/pricing
independent,PlanForge,percent,25,yes,30,no,sid,8%,PlanForge,https://planforge.example/?ref=1,Project management,Planning with Gantt charts and workload views.,15,month,yes,no,,Boards|Gantt charts|Workload view|Time tracking,Detailed planning,No free plan|Steeper learning curve,Web|Windows|Mac,4.2,640,Example Reviews,https://planforge.example/pricing
independent,Solo Desk,flat,12,no,45,yes,subid,2%,Solo Desk,https://solodesk.example/?ref=1,Project management,A simple tracker for one or two people.,49,once,no,no,2,Boards|Offline mode,One-time price,Two users at most,Mac|Windows,4.0,90,Example Reviews,https://solodesk.example/buy`;
export const KEYWORDS = `keyword,volume,difficulty,cpc
best project management software,22000,68,14.50
project management software for small teams,2400,35,9.10
free project management software,5400,52,7.00
taskly vs planforge,320,12,4.00
taskly alternatives,480,18,5.20
how to plan a project,3600,40,1.10`;
export async function workspaceWithSite(o: Parameters<typeof account>[0] = { plan: "growth" }) {
  const c = await account(o), ws = c.workspaceId;
  const r = await tenant(ws, async (tx) => {
    await importCatalog(tx, ws, c.actor, CATALOG, { source: "network export", verified: true });
    const nicheId = await createNiche(tx, ws, c.actor, { name: "Project tools", category: "Project management" }); await importKeywords(tx, ws, c.actor, nicheId, KEYWORDS, "keyword tool", true);
    const products = (await tx`select id, slug, name from products order by price_cents`) as unknown as { id: string; slug: string; name: string }[];
    const siteId = await createSite(tx, ws, c.actor, { name: `Team Tools ${ws.slice(0, 4)}`, tagline: "Plain comparisons of project tools.", nicheId, productIds: products.map((p) => p.id), publisher: "Example Media", contactEmail: "hello@example.test" });
    return { nicheId, siteId, products };
  });
  return { c, ws, ...r };
}
export const t = <T>(ws: string, f: (tx: Tx) => Promise<T>) => tenant(ws, f);
/** Local fixture server standing in for a provider's API. Requests are captured for assertions. */
export async function fixture(hosts: string[], respond: (r: { method: string; url: string; headers: http.IncomingHttpHeaders; body: string }) => { status?: number; headers?: Record<string, string>; body?: unknown; hang?: boolean }) {
  const calls: { method: string; url: string; headers: http.IncomingHttpHeaders; body: string }[] = [];
  const s = http.createServer((q, a) => { let b = ""; q.on("data", (d) => (b += d)); q.on("end", () => { const c = { method: q.method!, url: q.url!, headers: q.headers, body: b }; calls.push(c); const r = respond(c); if (r.hang) return q.socket.destroy(); a.writeHead(r.status ?? 200, { "content-type": "application/json", ...r.headers }); a.end(typeof r.body === "string" ? r.body : JSON.stringify(r.body ?? {})); }); });
  await new Promise<void>((ok) => s.listen(0, "127.0.0.1", ok)); const base = `http://127.0.0.1:${(s.address() as AddressInfo).port}`;
  process.env.HTTP_TEST_ROUTES = hosts.map((h) => `${h}=${base}`).join(",");
  return { calls, close: () => { process.env.HTTP_TEST_ROUTES = ""; return new Promise((ok) => { s.closeAllConnections(); s.close(ok); }); } };
}
