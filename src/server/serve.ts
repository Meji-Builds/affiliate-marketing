import { system } from "@/core/db";
import { env } from "@/core/env";
import { resolvePlaceholders } from "@/modules/sites";

/** Generated pages run only their own script file. Everything else is refused by the browser. */
export const siteHeaders = (type: string): Record<string, string> => ({
  "content-type": type, "x-content-type-options": "nosniff", "referrer-policy": "strict-origin-when-cross-origin",
  "content-security-policy": `default-src 'none'; script-src 'self'; style-src 'self'; img-src 'self' https: data:; connect-src 'self' ${env.appUrl}; form-action 'self' ${env.appUrl}; base-uri 'none'; frame-ancestors 'self' ${env.appUrl}`,
});

/** Serves one file of a website's live release. */
export async function serveSite(find: { slug: string } | { domain: string }, path: string, o: { base: string; origin: string; etag?: string | null; search?: string }) {
  const sys = system();
  const [s] = await sys`select s.id, s.status, s.live_release_id, w.stopped_at from sites s join workspaces w on w.id = s.workspace_id
    where ${"slug" in find ? sys`s.slug = ${find.slug}` : sys`s.custom_domain = ${find.domain} and s.domain_verified_at is not null`}`;
  const plain = (status: number, text: string, h = {}) => new Response(text, { status, headers: { "content-type": "text/plain; charset=utf-8", "x-robots-tag": "noindex", ...h } });
  if (!s?.live_release_id) return plain(404, "There is no website here.");
  if (s.status === "paused") return plain(503, "This website is paused.", { "retry-after": "3600" });
  const get = async (p: string) => (await sys`select f.content_type, f.hash, b.bytes from release_files f join blobs b on b.workspace_id = f.workspace_id and b.hash = f.hash where f.release_id = ${s.live_release_id} and f.path = ${p}`)[0];
  let f = await get(path), status = 200;
  if (!f && !path.endsWith("/") && !/\.\w+$/.test(path) && (await get(path + "/"))) return new Response(null, { status: 301, headers: { location: `${o.base}${path}/${o.search ?? ""}` } });
  if (!f) { f = await get("/404.html"); status = 404; if (!f) return plain(404, "Not found"); }
  const etag = `W/"${f.hash.slice(0, 24)}"`, headers = { ...siteHeaders(f.content_type), etag, "cache-control": "public, max-age=60, stale-while-revalidate=600" };
  if (status === 200 && o.etag === etag) return new Response(null, { status: 304, headers });
  return new Response(resolvePlaceholders(Buffer.from(f.bytes).toString("utf8"), o), { status, headers });
}
