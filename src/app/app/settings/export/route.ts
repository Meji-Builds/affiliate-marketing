import { strToU8, zipSync } from "fflate"; import { tenant } from "@/core/db"; import { audit } from "@/core/platform"; import { session } from "@/server/ctx"; import { hasRole } from "@/modules/auth"; import { publicError } from "@/server/request";
const TABLES = ["programs", "products", "catalog_changes", "niches", "niche_products", "keywords", "sites", "site_products", "contents", "content_versions", "links", "clicks", "conversions", "conversion_history", "payouts", "cost_ledger", "campaigns", "posts", "experiments", "search_metrics", "proposals", "reports", "workflows", "approvals", "agent_runs", "audit_log", "invoices"];
/** Everything the workspace owns, minus credentials and tokens. */
export async function GET() {
  const c = await session(); if (!c || !hasRole(c.role, "admin")) return new Response("Not found", { status: 404 });
  try {
    const files = await tenant(c.workspaceId, async (tx) => { const o: Record<string, Uint8Array> = {}; for (const t of TABLES) o[`${t}.json`] = strToU8(JSON.stringify(await tx`select * from ${tx(t)} limit 200000`, null, 1)); o["subscribers.json"] = strToU8(JSON.stringify(await tx`select id, site_id, email, status, tags, consent, confirmed_at, unsubscribed_at, created_at from subscribers`, null, 1)); await audit(tx, c.workspaceId, c.actor, "workspace.export"); return o; });
    return new Response(new Uint8Array(zipSync(files)), { headers: { "content-type": "application/zip", "content-disposition": `attachment; filename="workspace-${new Date().toISOString().slice(0, 10)}.zip"`, "cache-control": "no-store" } });
  } catch (e) { const x = publicError(e, "export"); return new Response(x.message, { status: x.status }); }
}
