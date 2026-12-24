import { z } from "zod";
import { json, system, tenant, type Tx } from "@/core/db"; import { sha256 } from "@/core/crypto"; import { UserError } from "@/core/errors"; import { entitlements, rateLimit } from "@/core/platform";
import { publicError } from "./request"; import { lastDays, overview } from "@/modules/analytics"; import { createContent, KINDS, type Kind } from "@/modules/content"; import { importConversions } from "@/modules/tracking"; import { startRun } from "@/modules/workflows/engine"; import { importCatalog } from "@/modules/catalog";

type Call = { tx: Tx; ws: string; actor: string; params: Record<string, string>; query: any; body: any; currency: string };
type Endpoint = { method: "GET" | "POST"; path: string; summary: string; scope: "read" | "write"; query?: z.ZodObject; body?: z.ZodType; run: (c: Call) => Promise<unknown>; status?: number };
const page = z.object({ limit: z.coerce.number().int().min(1).max(200).default(50), cursor: z.uuid().optional() });
/** Keyset pages in id order: stable while rows are being added. */
const list = (table: string, cols: string[], filters: Record<string, string> = {}) => async ({ tx, query }: Call) => {
  let where = query.cursor ? tx`where id > ${query.cursor}` : tx`where true`; for (const [k, col] of Object.entries(filters)) if (query[k] != null) where = tx`${where} and ${tx(col)} = ${query[k]}`;
  const rows = await tx`select ${tx(cols)} from ${tx(table)} ${where} order by id limit ${query.limit + 1}`, more = rows.length > query.limit, data = rows.slice(0, query.limit); return { data, next_cursor: more ? data.at(-1)!.id : null };
};
export const ENDPOINTS: Endpoint[] = [
  { method: "GET", path: "/products", summary: "List products", scope: "read", query: page.extend({ category: z.string().optional() }), run: list("products", ["id", "slug", "name", "category", "description", "price_cents", "currency", "price_period", "price_per_seat", "free_plan", "features", "strengths", "limitations", "platforms", "verified_at", "available", "updated_at"], { category: "category" }) },
  { method: "POST", path: "/products/import", summary: "Create or update products from CSV", scope: "write", body: z.object({ csv: z.string().min(1).max(10_000_000), source: z.string().min(1).max(120), verified: z.boolean().default(false) }), run: ({ tx, ws, actor, body }) => importCatalog(tx, ws, actor, body.csv, body) },
  { method: "GET", path: "/niches", summary: "List niches with their score, confidence and full breakdown", scope: "read", query: page, run: list("niches", ["id", "name", "category", "audience", "country", "score", "confidence", "breakdown", "status", "scored_at"]) },
  { method: "GET", path: "/websites", summary: "List websites", scope: "read", query: page, run: list("sites", ["id", "name", "slug", "tagline", "status", "language", "custom_domain", "created_at"]) },
  { method: "GET", path: "/contents", summary: "List articles", scope: "read", query: page.extend({ website_id: z.uuid().optional(), stage: z.string().optional() }), run: list("contents", ["id", "site_id", "kind", "title", "slug", "language", "stage", "target_keyword", "revision", "scheduled_at", "published_at", "updated_at"], { website_id: "site_id", stage: "stage" }) },
  { method: "GET", path: "/contents/{id}", summary: "Get one article with its text, sources and check results", scope: "read", run: async ({ tx, params }) => { const [c] = await tx`select id, site_id, kind, title, slug, language, stage, target_keyword, body_md, meta_title, meta_description, sources, checks, revision, published_at from contents where id = ${params.id}`; if (!c) throw new UserError("Not found", 404); return c; } },
  { method: "POST", path: "/contents", summary: "Start an article. It is drafted and checked in the background, then waits for approval", scope: "write", status: 202, body: z.object({ website_id: z.uuid(), kind: z.enum(Object.keys(KINDS) as [Kind, ...Kind[]]), title: z.string().max(160).optional(), keyword: z.string().max(120).optional(), product_ids: z.array(z.uuid()).max(20).optional(), brief: z.string().max(5000).optional(), language: z.string().regex(/^[a-z]{2}(-[A-Za-z]{2})?$/).optional() }), run: async ({ tx, ws, actor, body: b }) => ({ id: await createContent(tx, ws, actor, { siteId: b.website_id, kind: b.kind, title: b.title, keyword: b.keyword, productIds: b.product_ids, brief: b.brief, language: b.language }) }) },
  { method: "GET", path: "/conversions", summary: "List conversions, test records included and marked", scope: "read", query: page.extend({ status: z.string().optional(), network: z.string().optional() }), run: list("conversions", ["id", "network", "external_id", "click_id", "product_id", "site_id", "status", "sale_cents", "commission_cents", "currency", "is_test", "occurred_at", "updated_at"], { status: "status", network: "network" }) },
  { method: "POST", path: "/conversions/import", summary: "Import a network report from CSV. Repeating it updates and never double-counts", scope: "write", body: z.object({ csv: z.string().min(1).max(10_000_000), network: z.string().min(1).max(80), test: z.boolean().default(false) }), run: ({ tx, ws, actor, body }) => importConversions(tx, ws, actor, body.csv, { network: body.network, isTest: body.test }) },
  { method: "GET", path: "/analytics/overview", summary: "Totals for the last 1 to 90 days, in the workspace currency", scope: "read", query: z.object({ days: z.coerce.number().int().min(1).max(90).default(28) }), run: ({ tx, query, currency }) => overview(tx, currency, lastDays(query.days)) },
  { method: "GET", path: "/workflows", summary: "List workflows", scope: "read", query: page, run: list("workflows", ["id", "name", "description", "version", "enabled", "updated_at"]) },
  { method: "POST", path: "/workflows/{id}/runs", summary: "Start a workflow run", scope: "write", status: 202, body: z.object({ input: z.record(z.string(), z.unknown()).default({}) }), run: async ({ tx, ws, params, body }) => { if (!(await tx`select 1 from workflows where id = ${params.id}`).length) throw new UserError("Not found", 404); return { run_id: await startRun(tx, ws, params.id, "api", body.input) }; } },
  { method: "GET", path: "/runs/{id}", summary: "Get a workflow run and the result of each step", scope: "read", run: async ({ tx, params }) => { const [r] = await tx`select id, workflow_id, version, status, error, started_at, finished_at from workflow_runs where id = ${params.id}`; if (!r) throw new UserError("Not found", 404); return { ...r, steps: await tx`select node_id, status, attempt, output, error from workflow_steps where run_id = ${params.id}` }; } },
];

const reply = (body: unknown, status = 200, h: Record<string, string> = {}) => Response.json(body, { status, headers: { "cache-control": "no-store", ...h } });
const fail = (status: number, message: string, h?: Record<string, string>) => reply({ error: { message } }, status, h);
export async function handle(req: Request, segments: string[]): Promise<Response> {
  try {
    const key = req.headers.get("authorization")?.match(/^Bearer (aos_[\w-]+)$/)?.[1]; if (!key) return fail(401, "Send your key as: Authorization: Bearer aos_…", { "www-authenticate": "Bearer" });
    const [k] = await system()`update api_keys set last_used_at = now() where key_hash = ${sha256(key)} and revoked_at is null returning id, workspace_id, scopes, (select currency from workspaces where id = workspace_id) as currency`; if (!k) return fail(401, "This key is not valid or was revoked.");
    const rl = await rateLimit(`api:${k.id}`, 120, 60); if (rl.limited) return fail(429, "The limit is 120 requests a minute.", { "retry-after": String(rl.retryAfter) });
    const path = "/" + segments.join("/"); let params: Record<string, string> = {}, known = false;
    const e = ENDPOINTS.find((x) => { const a = x.path.split("/"), b = path.split("/"), p: Record<string, string> = {}; if (a.length !== b.length || !a.every((s, i) => (s.startsWith("{") ? ((p[s.slice(1, -1)] = b[i]), true) : s === b[i]))) return false; known = true; if (x.method !== req.method) return false; params = p; return true; });
    if (!e) return fail(known ? 405 : 404, known ? "Method not allowed" : "No such endpoint");
    if (Object.values(params).some((v) => !z.uuid().safeParse(v).success)) return fail(404, "Not found");
    if (!k.scopes.includes(e.scope)) return fail(403, "This key is read-only."); if (!(await entitlements(system(), k.workspace_id)).e.api_access) return fail(403, "API access is not included in this workspace's plan.");
    const issue = (z: any) => `${z.error.issues[0].path.join(".") || "request"}: ${z.error.issues[0].message}`;
    const q = (e.query ?? z.object({})).safeParse(Object.fromEntries(new URL(req.url).searchParams)); if (!q.success) return fail(400, issue(q));
    let body: any, raw = ""; if (e.method === "POST") { raw = await req.text(); if (raw.length > 11_000_000) return fail(413, "The request is too large."); let j: unknown; try { j = JSON.parse(raw || "{}"); } catch { return fail(400, "The body is not valid JSON."); } const b = e.body!.safeParse(j); if (!b.success) return fail(400, issue(b)); body = b.data; }
    const idem = e.method === "POST" ? req.headers.get("idempotency-key") : null, fp = sha256(`${path}\n${raw}`); if (idem && idem.length > 200) return fail(400, "Idempotency-Key is too long."); const status = e.status ?? 200;
    return await tenant(k.workspace_id, async (tx) => {
      if (idem) {
        await tx`select pg_advisory_xact_lock(hashtextextended(${`${k.workspace_id}:${idem}`}, 0))`; const [old] = await tx`select fingerprint, status, response from api_requests where key = ${idem}`;
        if (old) return old.fingerprint === fp ? reply(old.response, old.status, { "idempotent-replay": "true" }) : fail(422, "This Idempotency-Key was used for a different request.");
      }
      const out = await e.run({ tx, ws: k.workspace_id, actor: `api:${k.id}`, params, query: q.data, body, currency: k.currency });
      if (idem) await tx`insert into api_requests (workspace_id, key, fingerprint, status, response) values (${k.workspace_id}, ${idem}, ${fp}, ${status}, ${json(tx, out as object)})`;
      return reply(out, status);
    });
  } catch (x) { const p = publicError(x, "api"); return fail(p.status, p.message); }
}

const schema = (s: z.ZodType) => { const { $schema: _, ...x } = z.toJSONSchema(s, { io: "input" }) as any; return x; };
export function openapi(origin: string) {
  const paths: Record<string, any> = {}, err = { description: "Error", content: { "application/json": { schema: { type: "object", properties: { error: { type: "object", properties: { message: { type: "string" } } } } } } } };
  for (const e of ENDPOINTS) {
    const q = e.query ? schema(e.query) : { properties: {} };
    (paths[e.path] ??= {})[e.method.toLowerCase()] = { summary: e.summary, operationId: `${e.method.toLowerCase()}${e.path.replace(/[/{}]+(\w)?/g, (_, c) => (c ? c.toUpperCase() : ""))}`, "x-scope": e.scope,
      parameters: [...[...e.path.matchAll(/\{(\w+)\}/g)].map((m) => ({ name: m[1], in: "path", required: true, schema: { type: "string", format: "uuid" } })), ...Object.entries(q.properties).map(([name, s]) => ({ name, in: "query", required: false, schema: s })), ...(e.method === "POST" ? [{ name: "Idempotency-Key", in: "header", required: false, schema: { type: "string", maxLength: 200 }, description: "Repeat a request with the same key to get the first answer again." }] : [])],
      ...(e.body && { requestBody: { required: true, content: { "application/json": { schema: schema(e.body) } } } }), responses: { [e.status ?? 200]: { description: "Success", content: { "application/json": { schema: { type: "object" } } } }, "4XX": err } };
  }
  return { openapi: "3.1.0", info: { title: "AffiliateOS API", version: "1", description: "Amounts are integers in the smallest currency unit. Times are UTC. The limit is 120 requests a minute for each key." }, servers: [{ url: `${origin}/api/v1` }], security: [{ key: [] }], components: { securitySchemes: { key: { type: "http", scheme: "bearer" } } }, paths };
}
