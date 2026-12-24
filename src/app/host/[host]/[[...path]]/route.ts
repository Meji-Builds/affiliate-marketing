import type { NextRequest } from "next/server";
import { serveSite } from "@/server/serve";
import { env } from "@/core/env";

/** Reached only through the proxy, which rewrites requests for hosts other than the application's own. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ host: string; path?: string[] }> }) {
  const { host: raw, path: parts } = await params, host = decodeURIComponent(raw), url = new URL(req.url);
  const suffix = env.sitesDomain ? "." + env.sitesDomain.replace(/:\d+$/, "") : null, sub = suffix && host.endsWith(suffix) ? host.slice(0, -suffix.length) : null;
  const joined = "/" + (parts ?? []).map(decodeURIComponent).join("/"), path = joined !== "/" && url.pathname.endsWith("/") ? joined + "/" : joined;
  const origin = `${env.appUrl.startsWith("https") ? "https" : "http"}://${req.headers.get("host")}`;
  return serveSite(sub ? { slug: sub } : { domain: host }, path, { base: "", origin, etag: req.headers.get("if-none-match"), search: url.search });
}
