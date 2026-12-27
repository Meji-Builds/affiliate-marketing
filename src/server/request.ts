import { env } from "@/core/env";
import { messageOf, PermanentError, UserError } from "@/core/errors";
import { randomToken } from "@/core/crypto";
import type { Visit } from "@/modules/tracking";

/**
 * The client address. Behind N proxies it is the Nth entry from the right, the only one a client cannot forge.
 * With no proxy, the server sets the header itself unless the client sent one, so set TRUSTED_PROXIES in production.
 */
export function clientIp(h: Headers) {
  const direct = env.clientIpHeader && h.get(env.clientIpHeader)?.trim(); if (direct) return direct;
  const list = (h.get("x-forwarded-for") ?? "").split(",").map((s) => s.trim()).filter(Boolean);
  return list[Math.max(0, list.length - Math.max(1, env.trustedProxies))] ?? "unknown";
}
export const visit = (h: Headers): Visit => ({ ip: clientIp(h), ua: h.get("user-agent") ?? "", headers: h });

/** Logs unexpected errors with a reference and hides their detail from the caller. */
export function publicError(e: unknown, where: string): { message: string; status: number } {
  if (e instanceof UserError) return { message: e.message, status: e.status };
  if (e instanceof PermanentError) return { message: e.message, status: 422 };
  const ref = randomToken(6);
  console.error(JSON.stringify({ t: new Date().toISOString(), level: "error", msg: where, ref, error: messageOf(e), stack: e instanceof Error ? e.stack : undefined }));
  return { message: `Something went wrong on our side. Reference: ${ref}`, status: 500 };
}
export const CORS = { "access-control-allow-origin": "*", "access-control-allow-methods": "POST, OPTIONS", "access-control-allow-headers": "content-type" };
