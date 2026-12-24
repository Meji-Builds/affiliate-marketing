import { system } from "@/core/db";
export async function GET(_: Request, { params }: { params: Promise<{ hash: string }> }) {
  const { hash } = await params; if (!/^[0-9a-f]{64}$/.test(hash)) return new Response("Not found", { status: 404 });
  const [m] = await system()`select m.mime, b.bytes from media m join blobs b on b.workspace_id = m.workspace_id and b.hash = m.hash where m.hash = ${hash} limit 1`;
  if (!m) return new Response("Not found", { status: 404 });
  return new Response(new Uint8Array(m.bytes), { headers: { "content-type": m.mime, "cache-control": "public, max-age=31536000, immutable", "x-content-type-options": "nosniff", "content-security-policy": "default-src 'none'" } });
}
