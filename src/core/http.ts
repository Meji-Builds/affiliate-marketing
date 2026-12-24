import http from "node:http";
import https from "node:https";
import { lookup } from "node:dns";
import { BlockList, isIP } from "node:net";
import { PermanentError } from "./errors";

const blocked = new BlockList();
for (const [net, bits] of [["0.0.0.0", 8], ["10.0.0.0", 8], ["100.64.0.0", 10], ["127.0.0.0", 8], ["169.254.0.0", 16], ["172.16.0.0", 12], ["192.0.0.0", 24], ["192.0.2.0", 24], ["192.88.99.0", 24], ["192.168.0.0", 16], ["198.18.0.0", 15], ["198.51.100.0", 24], ["203.0.113.0", 24], ["224.0.0.0", 4], ["240.0.0.0", 4]] as const)
  blocked.addSubnet(net, bits, "ipv4");

export function isPublicAddress(ip: string): boolean {
  const v = isIP(ip);
  if (v === 4) return !blocked.check(ip, "ipv4");
  if (v !== 6) return false;
  const bytes = expandV6(ip);
  if (!bytes) return false;
  const v4 = (o: number) => bytes.slice(o, o + 4).join(".");
  const zero = (a: number, b: number) => bytes.slice(a, b).every((x) => x === 0);
  // Addresses that embed IPv4: mapped/compatible, NAT64 and 6to4.
  if (zero(0, 10) && ((bytes[10] === 0xff && bytes[11] === 0xff) || zero(10, 12))) return isPublicAddress(v4(12));
  if (bytes[0] === 0 && bytes[1] === 0x64 && bytes[2] === 0xff && bytes[3] === 0x9b) return isPublicAddress(v4(12));
  if (bytes[0] === 0x20 && bytes[1] === 0x02) return isPublicAddress(v4(2));
  // Only global unicast 2000::/3, minus documentation and Teredo ranges.
  if ((bytes[0] & 0xe0) !== 0x20) return false;
  if (bytes[0] === 0x20 && bytes[1] === 0x01 && ((bytes[2] === 0x0d && bytes[3] === 0xb8) || (bytes[2] === 0 && bytes[3] === 0))) return false;
  return true;
}
function expandV6(ip: string): number[] | null {
  let s = ip.split("%")[0];
  const dotted = s.match(/(\d+)\.(\d+)\.(\d+)\.(\d+)$/);
  if (dotted) {
    const p = dotted.slice(1).map(Number);
    s = s.slice(0, dotted.index) + ((p[0] << 8) | p[1]).toString(16) + ":" + ((p[2] << 8) | p[3]).toString(16);
  }
  const [a, b] = s.split("::");
  const l = a ? a.split(":") : [], r = b !== undefined ? (b ? b.split(":") : []) : [];
  const groups = b !== undefined ? [...l, ...Array(Math.max(0, 8 - l.length - r.length)).fill("0"), ...r] : l;
  if (groups.length !== 8) return null;
  return groups.flatMap((h) => { const n = parseInt(h, 16); return [n >> 8, n & 255]; });
}

export type HttpResponse = { status: number; headers: http.IncomingHttpHeaders; text: string; url: string };
export type HttpOptions = {
  method?: string; headers?: Record<string, string>; body?: string | Uint8Array;
  timeoutMs?: number; maxBytes?: number; maxRedirects?: number;
};

/** Test-only escape hatch: "host=http://127.0.0.1:port,..." reroutes named hosts to local fixture servers. */
function testRoute(u: URL): URL | null {
  const map = process.env.NODE_ENV === "production" ? "" : (process.env.HTTP_TEST_ROUTES ?? "");
  for (const pair of map.split(",")) {
    const [host, target] = pair.split("=");
    if (host && target && host === u.host) return new URL(u.pathname + u.search, target);
  }
  return null;
}

/**
 * Outbound HTTP for every server-side request. The address is validated inside the socket's own
 * DNS lookup, so a name cannot resolve publicly for a check and privately for the connection.
 */
export async function request(url: string, o: HttpOptions = {}): Promise<HttpResponse> {
  let current = new URL(url), method = o.method ?? "GET", body = o.body, headers = { ...(o.headers ?? {}) };
  for (let hop = 0; ; hop++) {
    const res = await once(current, { ...o, method, body, headers });
    const loc = res.headers.location;
    if (![301, 302, 303, 307, 308].includes(res.status) || !loc || (o.maxRedirects ?? 3) === 0) return res;
    if (hop >= (o.maxRedirects ?? 3)) throw new PermanentError("Too many redirects");
    const next = new URL(loc, current);
    if (next.origin !== current.origin) headers = Object.fromEntries(Object.entries(headers).filter(([k]) => !/^(authorization|cookie|x-api-key)$/i.test(k)));
    if (res.status === 303 || (method === "POST" && res.status < 307)) { method = "GET"; body = undefined; }
    current = next;
  }
}

function once(url: URL, o: HttpOptions & { method: string }): Promise<HttpResponse> {
  const route = testRoute(url), target = route ?? url;
  if (!["http:", "https:"].includes(target.protocol)) throw new PermanentError(`Refusing ${target.protocol} URL`);
  if (target.username || target.password) throw new PermanentError("URLs with embedded credentials are refused");
  const host = target.hostname.replace(/^\[|\]$/g, "");
  if (!route) {
    if (isIP(host) && !isPublicAddress(host)) throw new PermanentError(`Refusing private address ${host}`);
    if (target.port && !["80", "443", "8080", "8443"].includes(target.port)) throw new PermanentError(`Refusing port ${target.port}`);
  }
  return new Promise((ok, no) => {
    const req = (target.protocol === "https:" ? https : http).request(target, {
      method: o.method,
      headers: { "user-agent": "AffiliateOS/1.0", accept: "*/*", ...o.headers },
      signal: AbortSignal.timeout(o.timeoutMs ?? 15_000),
      ...(route ? {} : {
        lookup: (name: string, opt: object, cb: (e: Error | null, a?: unknown, f?: number) => void) =>
          lookup(name, { ...opt, all: true }, (e, addrs) => {
            if (e) return cb(e);
            const bad = addrs.find((a) => !isPublicAddress(a.address));
            if (bad || !addrs.length) return cb(new PermanentError(`Refusing ${name}: resolves to a private address`));
            if ((opt as { all?: boolean }).all) cb(null, addrs); else cb(null, addrs[0].address, addrs[0].family);
          }),
      }),
    } as https.RequestOptions, (res) => {
      const chunks: Buffer[] = []; let size = 0;
      res.on("data", (c: Buffer) => {
        size += c.length;
        if (size > (o.maxBytes ?? 5_000_000)) req.destroy(new PermanentError("Response too large"));
        else chunks.push(c);
      });
      res.on("end", () => ok({ status: res.statusCode ?? 0, headers: res.headers, text: Buffer.concat(chunks).toString("utf8"), url: url.href }));
      res.on("error", no);
    });
    req.on("error", no);
    req.end(o.body);
  });
}
