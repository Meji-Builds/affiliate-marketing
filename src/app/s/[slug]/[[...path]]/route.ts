import type { NextRequest } from "next/server";
import { serveSite } from "@/server/serve";
import { env } from "@/core/env";

export async function GET(req: NextRequest, { params }: { params: Promise<{ slug: string }> }) {
  const { slug } = await params, base = `/s/${slug}`, path = decodeURI(new URL(req.url).pathname).slice(base.length);
  if (!path) return new Response(null, { status: 301, headers: { location: `${base}/${req.nextUrl.search}` } });
  return serveSite({ slug }, path, { base, origin: env.appUrl + base, etag: req.headers.get("if-none-match"), search: req.nextUrl.search });
}
