import { rateLimit } from "@/core/platform";
import { isUuid } from "@/modules/util";
import { recordClick, recordView, recordVitals } from "@/modules/tracking";
import { CORS, publicError, visit } from "@/server/request";

const done = () => new Response(null, { status: 204, headers: CORS });
export const OPTIONS = done;
/** Measurement beacon for published sites. It always answers 204, so a visitor never sees a failure. */
export async function POST(req: Request) {
  try {
    const v = visit(req.headers), text = await req.text(); if (text.length > 4000) return done();
    const d = JSON.parse(text); if (!isUuid(d.site)) return done();
    if ((await rateLimit(`t:${v.ip}`, 240, 60)).limited) return done();
    if (d.kind === "view") await recordView(d.site, v, d);
    else if (d.kind === "vitals") await recordVitals(d.site, v, d);
    else if (d.kind === "click" && typeof d.link === "string") await recordClick(d.link, v, { id: d.id, contentId: d.content, placement: String(d.placement ?? "").slice(0, 100), experimentId: d.exp, arm: d.arm, campaign: d.campaign ? String(d.campaign).slice(0, 100) : null, redirecting: false });
  } catch (e) { if (!(e instanceof SyntaxError)) publicError(e, "beacon"); }
  return done();
}
