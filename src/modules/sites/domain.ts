import { resolveTxt } from "node:dns/promises";
import { system, isUniqueViolation, type Tx } from "@/core/db";
import { randomToken } from "@/core/crypto";
import { UserError } from "@/core/errors";
import { audit, entitlements } from "@/core/platform";
import { env } from "@/core/env";

export const TXT_PREFIX = "_affiliateos";
/** Attaches a domain. It serves nothing until its owner proves control with a DNS record. */
export async function setDomain(tx: Tx, ws: string, actor: string, siteId: string, raw: string) {
  const d = raw.trim().toLowerCase().replace(/^https?:\/\//, "").replace(/[/:].*$/, "");
  if (!d) { await tx`update sites set custom_domain = null, domain_verified_at = null where id = ${siteId}`; await audit(tx, ws, actor, "domain.remove", siteId); return; }
  if (!(await entitlements(tx, ws)).e.custom_domains) throw new UserError("Custom domains are not included in your plan.");
  if (!/^(?=.{4,253}$)([a-z0-9]([a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z]{2,}$/.test(d)) throw new UserError("Enter a domain such as reviews.example.com.");
  const own = [new URL(env.appUrl).hostname, env.sitesDomain].filter(Boolean) as string[];
  if (own.some((o) => d === o || d.endsWith("." + o))) throw new UserError("That domain belongs to this platform.");
  await tx`update sites set custom_domain = ${d}, domain_token = ${"aos-" + randomToken(18)}, domain_verified_at = null where id = ${siteId}`;
  await audit(tx, ws, actor, "domain.set", siteId, { domain: d });
}
/** Checks the DNS record. Any number of websites may claim a name, but only one can hold it verified. */
export async function verifyDomain(ws: string, siteId: string, lookup: (h: string) => Promise<string[][]> = resolveTxt) {
  const [s] = await system()`select custom_domain, domain_token from sites where id = ${siteId} and workspace_id = ${ws}`;
  if (!s?.custom_domain) throw new UserError("Add a domain first.");
  const host = `${TXT_PREFIX}.${s.custom_domain}`; let found: string[] = [];
  try { found = (await lookup(host)).map((r) => r.join("")); } catch { throw new UserError(`No TXT record was found at ${host}. DNS changes can take up to an hour.`); }
  if (!found.includes(s.domain_token)) throw new UserError(`The TXT record at ${host} has a different value.`);
  try { await system()`update sites set domain_verified_at = now() where id = ${siteId} and custom_domain = ${s.custom_domain}`; }
  catch (e) { if (isUniqueViolation(e)) throw new UserError("Another website already uses this domain."); throw e; }
}
