import { setSubscription } from "@/modules/distribution";
/** One-click unsubscribe (RFC 8058): mail clients send a POST with no page visit. */
export async function POST(req: Request) {
  const t = new URL(req.url).searchParams.get("token"); if (t) await setSubscription(t, "unsubscribed");
  return new Response("Unsubscribed", { headers: { "content-type": "text/plain" } });
}
