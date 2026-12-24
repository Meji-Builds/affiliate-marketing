import type { NextRequest } from "next/server";
import { recordClick } from "@/modules/tracking";
import { esc } from "@/modules/sites/render";
import { publicError, visit } from "@/server/request";

const HEAD = { "cache-control": "no-store", "x-robots-tag": "noindex, nofollow", "referrer-policy": "strict-origin-when-cross-origin" };
const page = (title: string, body: string, status: number) => new Response(`<!doctype html><html lang="en"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${title}</title><body>${body}</body></html>`, { status, headers: { ...HEAD, "content-type": "text/html; charset=utf-8", "content-security-policy": "default-src 'none'" } });

export async function GET(req: NextRequest, { params }: { params: Promise<{ code: string }> }) {
  const q = req.nextUrl.searchParams, cut = (k: string) => q.get(k)?.slice(0, 100) ?? null;
  try {
    const r = await recordClick((await params).code, visit(req.headers), { redirecting: true, contentId: q.get("c"), placement: cut("p"), experimentId: q.get("x"), arm: q.get("a"), campaign: cut("m"), referrer: req.headers.get("referer") });
    if (r?.url) return new Response(null, { status: 302, headers: { ...HEAD, location: r.url } });
    // Some programs forbid redirects. The visitor gets the plain link and chooses to follow it.
    if (r && "direct" in r) return page("Continue to the seller", `<h1>Continue to the seller</h1><p>This is an affiliate link. The site you came from may earn a commission.</p><p><a rel="sponsored nofollow" href="${esc(r.direct)}">${esc(new URL(r.direct!).host)}</a></p>`, 200);
    return page("Link not found", "<h1>This link no longer exists</h1>", 404);
  } catch (e) { const x = publicError(e, "go"); return page("Error", `<h1>${esc(x.message)}</h1>`, x.status); }
}
