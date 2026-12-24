import { tenant } from "@/core/db"; import { session } from "@/server/ctx"; import { siteHeaders } from "@/server/serve"; import { publicError } from "@/server/request";
import { resolvePlaceholders, snapshot } from "@/modules/sites"; import { buildSite, type HomeBlock } from "@/modules/sites/render"; import { isUuid } from "@/modules/util";
/** Renders the current draft for signed-in members. Nothing is stored, and measurement and tracked links are off. */
export async function GET(req: Request, { params }: { params: Promise<{ siteId: string; path?: string[] }> }) {
  const c = await session(), { siteId } = await params, url = new URL(req.url), base = `/preview/${siteId}`, text = (s: string, status: number) => new Response(s, { status, headers: { "content-type": "text/plain; charset=utf-8" } });
  if (!c) return text("Sign in to see this preview.", 401); if (!isUuid(siteId)) return text("Not found", 404);
  const path = decodeURI(url.pathname).slice(base.length) || "/"; if (path.startsWith("/off/")) return text("Links and forms are not active in a preview.", 200);
  try {
    const content = url.searchParams.get("content"), home = url.searchParams.get("home");
    const files = await tenant(c.workspaceId, async (tx) => { const s = await snapshot(tx, c.workspaceId, siteId, { preview: true, previewContentId: isUuid(content) ? content : undefined }); if (home) s.site.home = JSON.parse(home) as HomeBlock[]; return buildSite(s); });
    const f = files.get(path) ?? files.get(path + "/"); if (!f) return text("This page is not part of the current draft.", 404);
    return new Response(resolvePlaceholders(f.body.replaceAll("%%APP%%/media/", "/media/").replaceAll("%%APP%%", `${base}/off`), { base, origin: base }), { headers: { ...siteHeaders(f.type), "cache-control": "no-store", "x-robots-tag": "noindex" } });
  } catch (e) { const x = publicError(e, "preview"); return text(x.message, x.status); }
}
