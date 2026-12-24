import { enforceRate } from "@/core/platform";
import { subscribe } from "@/modules/distribution";
import { clientIp, CORS, publicError } from "@/server/request";

export const OPTIONS = () => new Response(null, { status: 204, headers: CORS });
export async function POST(req: Request) {
  const reply = (ok: boolean, message: string, status = 200) => Response.json({ ok, message }, { status, headers: CORS });
  try {
    const f = await req.formData(), ip = clientIp(req.headers), email = String(f.get("email") ?? "").trim().toLowerCase();
    if (f.get("consent") !== "yes") return reply(false, "Tick the box to agree to receive emails.", 400);
    await enforceRate(`sub:${ip}`, 10, 3600); await enforceRate(`sub:${email}`, 3, 86400);
    await subscribe(String(f.get("site") ?? ""), email, { ip, text: "Ticked: Send me emails from this website" });
    // The same answer whether or not the address was already subscribed.
    return reply(true, "Check your inbox and confirm your address.");
  } catch (e) { const x = publicError(e, "subscribe"); return reply(false, x.message, x.status); }
}
