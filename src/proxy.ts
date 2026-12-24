import { NextResponse, type NextRequest } from "next/server";
import { env } from "@/core/env";

/** Called by the orchestrator and the TLS proxy on an internal host name. The proxy refuses outside requests for /api/internal. */
const INTERNAL = /^\/api\/(health|internal)\//;

/** Sends requests for customer domains to the site server, and sets security headers on the application. */
export function proxy(req: NextRequest) {
  const host = (req.headers.get("host") ?? "").toLowerCase(), path = req.nextUrl.pathname, app = new URL(env.appUrl);
  if (host !== app.host && !INTERNAL.test(path)) {
    // Only published websites answer on other hosts. The application and its session cookie never do.
    const u = new URL(`/host/${encodeURIComponent(host.replace(/:\d+$/, ""))}${path}`, req.url); u.search = req.nextUrl.search;
    return NextResponse.rewrite(u);
  }
  if (path.startsWith("/host/")) return new NextResponse("Not found", { status: 404 });
  if (/^\/(_next\/static|s\/|media\/|go\/|api\/)/.test(path) || path === "/icon.svg") return NextResponse.next();
  if (path.startsWith("/preview/")) return NextResponse.next();
  if (path.length > 1 && path.endsWith("/")) return NextResponse.redirect(new URL(path.slice(0, -1) + req.nextUrl.search, env.appUrl), 308);

  const nonce = Buffer.from(crypto.randomUUID()).toString("base64"), dev = process.env.NODE_ENV === "development", embed = path.startsWith("/embed/");
  const csp = [
    "default-src 'self'", `script-src 'self' 'nonce-${nonce}' 'strict-dynamic'${dev ? " 'unsafe-eval'" : ""}`,
    // Inline style attributes position nodes on the workflow canvas and bars in charts.
    "style-src 'self' 'unsafe-inline'", "img-src 'self' data: blob: https:", "font-src 'self'", `connect-src 'self'${dev ? " ws:" : ""}`,
    "object-src 'none'", "base-uri 'none'", "form-action 'self'", "frame-src 'self'", `frame-ancestors ${embed ? "*" : "'none'"}`,
  ].join("; ");
  const h = new Headers(req.headers); h.set("x-nonce", nonce); h.set("content-security-policy", csp); h.set("x-path", path + req.nextUrl.search);
  const res = NextResponse.next({ request: { headers: h } });
  res.headers.set("content-security-policy", csp);
  res.headers.set("x-content-type-options", "nosniff"); res.headers.set("referrer-policy", "strict-origin-when-cross-origin"); res.headers.set("permissions-policy", "camera=(), microphone=(), geolocation=()");
  if (!embed) res.headers.set("x-frame-options", "DENY");
  if (app.protocol === "https:") res.headers.set("strict-transport-security", "max-age=31536000; includeSubDomains");
  return res;
}
