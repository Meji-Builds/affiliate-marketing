import { system } from "@/core/db";
import { env } from "@/core/env";
/** Asked by the TLS proxy before it requests a certificate, so nobody can make us issue them for arbitrary names. */
export async function GET(req: Request) {
  const d = (new URL(req.url).searchParams.get("domain") ?? "").toLowerCase(), sub = env.sitesDomain && d.endsWith("." + env.sitesDomain) ? d.slice(0, -env.sitesDomain.length - 1) : null;
  const [ok] = await system()`select 1 from sites where slug = ${sub ?? ""} or (custom_domain = ${d} and domain_verified_at is not null) limit 1`;
  return new Response(null, { status: ok || d === new URL(env.appUrl).hostname ? 200 : 404 });
}
