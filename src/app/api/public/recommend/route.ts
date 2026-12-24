import { enforceRate } from "@/core/platform";
import { isUuid } from "@/modules/util";
import { clientIp, CORS, publicError } from "@/server/request";
import { recommend } from "@/server/recommend";
export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
export async function POST(req: Request) {
  try {
    await enforceRate(`rec:${clientIp(req.headers)}`, 30, 60);
    const b = await req.json().catch(() => ({}));
    return Response.json(await recommend(String(b.q ?? ""), isUuid(b.site) ? b.site : undefined), { headers: CORS });
  } catch (e) { const x = publicError(e, "recommend"); return Response.json({ error: x.message }, { status: x.status, headers: CORS }); }
}
