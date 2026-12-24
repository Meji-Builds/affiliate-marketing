/** Load test against a running server: BASE=http://localhost:3100 SLUG=team-tools CODE=<link code> npm run test:load. Never point it at a server you do not own. */
export {};
const base = process.env.BASE ?? "http://localhost:3100", slug = process.env.SLUG ?? "team-tools", code = process.env.CODE, key = process.env.API_KEY, secs = Number(process.env.SECONDS ?? 6), conc = Number(process.env.CONCURRENCY ?? 32);
if (!/^https?:\/\/(localhost|127\.0\.0\.1)/.test(base) && !process.env.I_OWN_THIS_SERVER) throw new Error("Set I_OWN_THIS_SERVER=1 to test a remote server.");
const ip = () => `10.${Math.random() * 255 | 0}.${Math.random() * 255 | 0}.${Math.random() * 255 | 0}`, ua = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) Chrome/130.0";
const S: [string, () => Promise<Response>, number[]][] = [
  ["Published page", () => fetch(`${base}/s/${slug}/`), [200]],
  ["Published page, unchanged (ETag)", () => fetch(`${base}/s/${slug}/`, { headers: { "if-none-match": etag } }), [304]],
  ["Affiliate redirect, click stored", () => fetch(`${base}/go/${code}`, { redirect: "manual", headers: { "user-agent": ua, "x-forwarded-for": ip() } }), [302, 303, 307]],
  ["Visit beacon, stored", () => fetch(`${base}/api/public/t`, { method: "POST", headers: { "user-agent": ua, "x-forwarded-for": ip() }, body: JSON.stringify({ site: siteId, kind: "view", path: "/" }) }), [200, 204]],
  ["Landing page, rendered", () => fetch(`${base}/`), [200]],
];
let etag = "", siteId = ""; const first = await fetch(`${base}/s/${slug}/`); if (first.status !== 200) throw new Error(`No live website at /s/${slug}/`); etag = first.headers.get("etag") ?? ""; siteId = (await first.text()).match(/data-site="([^"]+)"/)![1]; void key;
let failed = false; console.log(`${conc} connections, ${secs} s each\n\n| Request | Requests/s | p50 ms | p95 ms | p99 ms | Errors |\n|---|---:|---:|---:|---:|---:|`);
for (const [name, hit, ok] of S) {
  if (name.startsWith("Affiliate") && !code) continue; const t: number[] = [], end = Date.now() + secs * 1000; let bad = 0;
  await Promise.all(Array.from({ length: conc }, async () => { while (Date.now() < end) { const a = performance.now(); try { const r = await hit(); await r.arrayBuffer(); if (!ok.includes(r.status)) bad++; } catch { bad++; } t.push(performance.now() - a); } }));
  t.sort((a, b) => a - b); const q = (p: number) => t[Math.floor(t.length * p)].toFixed(1); if (bad) failed = true; console.log(`| ${name} | ${(t.length / secs).toFixed(0)} | ${q(0.5)} | ${q(0.95)} | ${q(0.99)} | ${bad} |`);
}
process.exit(failed ? 1 : 0);
