import { handleWebhook } from "@/modules/billing";
import { publicError } from "@/server/request";
export async function POST(req: Request) {
  try { return Response.json({ received: true, results: await handleWebhook("paystack", req.headers, await req.text()) }); }
  catch (e) { const x = publicError(e, "webhook:paystack"); return Response.json({ error: x.message }, { status: x.status }); }
}
