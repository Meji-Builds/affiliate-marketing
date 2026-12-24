import { describe, expect, it } from "vitest";
import { sha256 } from "@/core/crypto"; import { system } from "@/core/db"; import { handle, ENDPOINTS, openapi } from "@/server/api"; import { performance as perf, lastDays } from "@/modules/analytics"; import { setDomain, verifyDomain, TXT_PREFIX } from "@/modules/sites/domain"; import { TEMPLATES } from "@/modules/workflows/templates"; import { validate } from "@/modules/workflows/schema";
import { account, t, useDatabase, workspaceWithSite } from "../helpers";
useDatabase();
const key = async (ws: string, scopes = ["read", "write"]) => { const k = `aos_${ws.replace(/-/g, "")}${scopes.length}`; await t(ws, (tx) => tx`insert into api_keys (workspace_id, name, prefix, key_hash, scopes) values (${ws}, 'k', 'aos_', ${sha256(k)}, ${scopes})`); return k; };
const call = (k: string | null, method: string, path: string, body?: unknown, h: Record<string, string> = {}) => { const u = new URL(`http://x/api/v1${path}`); return handle(new Request(u, { method, headers: { ...(k && { authorization: `Bearer ${k}` }), ...h }, body: body === undefined ? undefined : JSON.stringify(body) }), u.pathname.split("/").slice(3)); };
describe("API", () => {
  it("rejects missing, unknown and revoked keys", async () => {
    const { ws } = await workspaceWithSite(), k = await key(ws); expect((await call(null, "GET", "/products")).status).toBe(401); expect((await call("aos_nope", "GET", "/products")).status).toBe(401); expect((await call(k, "GET", "/products")).status).toBe(200);
    await t(ws, (tx) => tx`update api_keys set revoked_at = now()`); expect((await call(k, "GET", "/products")).status).toBe(401);
  });
  it("shows only its own workspace's data, even by id", async () => {
    const a = await workspaceWithSite(), b = await workspaceWithSite(), k = await key(a.ws), ids = (await (await call(k, "GET", "/websites")).json()).data.map((s: any) => s.id); expect(ids).toEqual([a.siteId]);
    const r = await call(k, "POST", "/contents", { website_id: b.siteId, kind: "guide", title: "Intruder" }); expect(r.status).toBe(400); expect(await t(b.ws, (tx) => tx`select 1 from contents`)).toHaveLength(0);
  });
  it("enforces the scope and the plan", async () => {
    const { ws, siteId } = await workspaceWithSite(), k = await key(ws, ["read"]); expect((await call(k, "POST", "/contents", { website_id: siteId, kind: "guide" })).status).toBe(403);
    const free = await account(), f = await key(free.workspaceId); expect((await call(f, "GET", "/products")).status).toBe(403);
  });
  it("pages without gaps or repeats, and validates queries", async () => {
    const { ws } = await workspaceWithSite(), k = await key(ws), seen: string[] = []; let cursor = ""; do { const r = await (await call(k, "GET", `/products?limit=2${cursor && `&cursor=${cursor}`}`)).json(); seen.push(...r.data.map((p: any) => p.id)); cursor = r.next_cursor; } while (cursor); expect(new Set(seen).size).toBe(3); expect(seen).toHaveLength(3);
    expect((await call(k, "GET", "/products?limit=9999")).status).toBe(400); expect((await call(k, "GET", "/contents/not-an-id")).status).toBe(404); expect((await call(k, "DELETE", "/products")).status).toBe(405); expect((await call(k, "GET", "/nothing")).status).toBe(404);
  });
  it("replays a repeated write instead of doing it twice, also when sent at the same time", async () => {
    const { ws, siteId } = await workspaceWithSite(), k = await key(ws), b = { website_id: siteId, kind: "comparison" }, h = { "idempotency-key": "one" }, rs = await Promise.all([1, 2, 3].map(() => call(k, "POST", "/contents", b, h))); expect(rs.map((r) => r.status)).toEqual([202, 202, 202]);
    expect(new Set(await Promise.all(rs.map(async (r) => (await r.json()).id))).size).toBe(1); expect(await t(ws, (tx) => tx`select 1 from contents`)).toHaveLength(1); expect((await call(k, "POST", "/contents", { ...b, kind: "guide" }, h)).status).toBe(422);
  });
  it("limits each key to 120 requests a minute", async () => { const { ws } = await workspaceWithSite(), k = await key(ws), s = await Promise.all(Array.from({ length: 125 }, () => call(k, "GET", "/runs/x").then((r) => r.status))); expect(s.filter((x) => x === 429)).toHaveLength(5); });
  it("answers every read endpoint, and describes all of them", async () => {
    const { ws } = await workspaceWithSite(), k = await key(ws); for (const e of ENDPOINTS.filter((e) => e.method === "GET" && !e.path.includes("{"))) expect((await call(k, "GET", e.path)).status, e.path).toBe(200);
    const o = openapi("https://x.test"); for (const e of ENDPOINTS) expect(o.paths[e.path][e.method.toLowerCase()]).toBeTruthy();
  });
});
describe("custom domains", () => {
  it("goes live only for the workspace that controls its DNS", async () => {
    const a = await workspaceWithSite(), b = await workspaceWithSite(), dom = "shop.example.org"; await t(a.ws, (tx) => setDomain(tx, a.ws, "user:x", a.siteId, dom)); await t(b.ws, (tx) => setDomain(tx, b.ws, "user:x", b.siteId, dom));
    const [{ domain_token }] = await t(a.ws, (tx) => tx`select domain_token from sites where id = ${a.siteId}`), dns = async (h: string) => { expect(h).toBe(`${TXT_PREFIX}.${dom}`); return [[domain_token]]; };
    await expect(verifyDomain(b.ws, b.siteId, dns)).rejects.toThrow(); await verifyDomain(a.ws, a.siteId, dns); const s = await system()`select id from sites where custom_domain = ${dom} and domain_verified_at is not null`; expect(s.map((x) => x.id)).toEqual([a.siteId]);
  });
});
it("reports performance by every dimension", async () => { const { ws } = await workspaceWithSite(); for (const d of ["site", "product", "content", "campaign", "network", "country"] as const) expect(Array.isArray(await t(ws, (tx) => perf(tx, d, "USD", lastDays(28))))).toBe(true); });
it.each(TEMPLATES.map((x) => [x.name, x.definition] as const))("ships a valid workflow template: %s", (_, d) => { expect(validate(d)).toMatchObject({ ok: true }); });
