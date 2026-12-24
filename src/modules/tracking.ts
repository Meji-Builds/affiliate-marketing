import { hmac } from "@/core/crypto";
import { json, system, tenant, type Tx } from "@/core/db";
import { env } from "@/core/env";
import { UserError, messageOf } from "@/core/errors";
import { audit, emit, notify } from "@/core/platform";
import { cents, parseCsv } from "./csv";
import { httpUrl, isUuid } from "./util";

export type Visit = { ip: string; ua: string; headers: Headers };
const BOT = /bot|crawl|spider|slurp|preview|facebookexternalhit|embedly|quora link|whatsapp|telegram|curl|wget|python|java\/|go-http|headless|phantom|lighthouse|pingdom|uptime|monitor|scrap|axios|node-fetch|undici|okhttp|libwww|affiliateos/i;
export function classify(v: Visit): { bot: boolean; reason: string | null; device: string } {
  const h = v.headers, device = /ipad|tablet/i.test(v.ua) ? "tablet" : /mobi|android|iphone/i.test(v.ua) ? "mobile" : "desktop";
  const reason = !v.ua ? "no user agent" : BOT.test(v.ua) ? "known automation" : /prefetch|prerender/i.test(h.get("sec-purpose") ?? h.get("purpose") ?? "") ? "prefetch" : !h.get("accept-language") ? "no language header" : null;
  return { bot: !!reason, reason, device };
}
/** One-way visitor code. The key includes the date and site, so it cannot follow anyone across days or sites. */
export const visitorCode = (v: Visit, siteId: string) => hmac("sha256", env.required("ENCRYPTION_KEY"), `${new Date().toISOString().slice(0, 10)}|${siteId}|${v.ip}|${v.ua}`).slice(0, 24);
const host = (r?: string | null) => { try { return r ? new URL(r).hostname.slice(0, 120) : null; } catch { return null; } };
/** Country comes only from a CDN header the operator has put in front of the app. */
const country = (h: Headers) => { const c = env.trustedProxies ? h.get("cf-ipcountry") ?? h.get("x-vercel-ip-country") : null; return c && /^[A-Z]{2}$/.test(c) && c !== "XX" ? c : null; };

/** Records a click and returns the destination. `id` becomes the network's sub-id, which ties a later sale to it. */
export async function recordClick(code: string, v: Visit, o: { id?: string; contentId?: string | null; placement?: string | null; experimentId?: string | null; arm?: string | null; campaign?: string | null; redirecting: boolean; referrer?: string | null }) {
  const [l] = await system()`
    select l.*, p.affiliate_url, p.available, g.redirect_allowed, g.subid_param from links l join products p on p.id = l.product_id join programs g on g.id = p.program_id where l.code = ${code}`;
  if (!l) return null;
  if (o.redirecting && !l.redirect_allowed) return { url: null, direct: l.affiliate_url as string };
  const c = classify(v), visitor = visitorCode(v, l.site_id ?? l.workspace_id), geo = country(v.headers);
  const [{ id, bot }] = await tenant(l.workspace_id, async (tx) => {
    const [{ n }] = await tx`select count(*)::int as n from clicks where visitor = ${visitor} and created_at > now() - interval '1 minute'`;
    const flood = !c.bot && n >= 20;
    const contentId = isUuid(o.contentId) ? (await tx`select id from contents where id = ${o.contentId} and site_id = ${l.site_id}`)[0]?.id : l.content_id;
    const campaignId = l.campaign_id ?? (o.campaign ? (await tx`select id from campaigns where utm_campaign = ${o.campaign}`)[0]?.id : null);
    const exp = isUuid(o.experimentId) && ["control", "variant"].includes(o.arm ?? "") ? (await tx`select id from experiments where id = ${o.experimentId} and site_id = ${l.site_id} and status = 'running'`)[0]?.id : null;
    const rows = await tx`insert into clicks ${tx({ ...(isUuid(o.id) ? { id: o.id } : {}), workspace_id: l.workspace_id, link_id: l.id, product_id: l.product_id, site_id: l.site_id, content_id: contentId ?? null, campaign_id: campaignId ?? null, visitor, country: geo, referrer_host: host(o.referrer), device: c.device, is_bot: c.bot || flood, bot_reason: flood ? "more than 20 clicks a minute" : c.reason, experiment_id: exp ?? null, variant: exp ? o.arm : null } as any)} on conflict do nothing returning id, is_bot as bot`;
    return rows.length ? (rows as any) : [{ id: null, bot: true }];
  });
  const url = new URL((geo && l.geo_urls[geo]) || l.affiliate_url);
  if (l.subid_param && id && !bot) url.searchParams.set(l.subid_param, id);
  for (const [k, val] of Object.entries(l.utm as Record<string, string>)) url.searchParams.set(`utm_${k}`, val);
  return { url: httpUrl(url.href), id };
}

export async function recordView(siteId: string, v: Visit, d: any) {
  const [s] = await system()`select workspace_id from sites where id = ${siteId} and live_release_id is not null`;
  if (!s) return;
  const c = classify(v), utm = Object.fromEntries(Object.entries(d.utm ?? {}).filter(([k, x]) => ["source", "medium", "campaign", "content", "term"].includes(k) && typeof x === "string").map(([k, x]) => [k, (x as string).slice(0, 100)]));
  await tenant(s.workspace_id, async (tx) => {
    const exp = isUuid(d.exp) && ["control", "variant"].includes(d.arm) ? (await tx`select id from experiments where id = ${d.exp} and site_id = ${siteId} and status = 'running'`)[0]?.id : null;
    await tx`insert into pageviews (workspace_id, site_id, content_id, path, visitor, country, referrer_host, utm, device, is_bot, bot_reason, experiment_id, variant)
      values (${s.workspace_id}, ${siteId}, (select id from contents where id = ${isUuid(d.content) ? d.content : null} and site_id = ${siteId}), ${String(d.path ?? "/").slice(0, 300)}, ${visitorCode(v, siteId)}, ${country(v.headers)}, ${host(d.ref)}, ${json(tx, utm)}, ${c.device}, ${c.bot}, ${c.reason}, ${exp ?? null}, ${exp ? d.arm : null})`;
  });
}
export async function recordVitals(siteId: string, v: Visit, d: any) {
  const [s] = await system()`select workspace_id from sites where id = ${siteId} and live_release_id is not null`;
  if (!s || classify(v).bot) return;
  const rows = ([["LCP", d.lcp, 120_000], ["CLS", d.cls, 100], ["INP", d.inp, 60_000]] as const).filter(([m, x, max]) => typeof x === "number" && x >= 0 && x < max && (m === "CLS" || x > 0)).map(([metric, value]) => ({ workspace_id: s.workspace_id, site_id: siteId, path: String(d.path ?? "/").slice(0, 300), metric, value }));
  if (rows.length) await tenant(s.workspace_id, (tx) => tx`insert into web_vitals ${tx(rows as any)}`);
}

const STATUS: Record<string, string> = { pending: "pending", new: "pending", open: "pending", approved: "approved", confirmed: "approved", locked: "approved", validated: "approved", paid: "paid", closed: "paid", reversed: "reversed", declined: "reversed", refunded: "reversed", rejected: "reversed", deleted: "reversed", cancelled: "reversed", canceled: "reversed" };
export type ConversionRow = { external_id: string; click_id?: string | null; status: string; sale_cents: number; commission_cents: number; currency: string; occurred_at: Date };

/** Inserts or updates one network-reported conversion. Repeating the same report changes nothing. */
export async function upsertConversion(tx: Tx, ws: string, network: string, r: ConversionRow, o: { batchId?: string; isTest?: boolean } = {}) {
  const status = STATUS[r.status.toLowerCase()];
  if (!status) throw new UserError(`Unknown status "${r.status}"`);
  if (!r.external_id) throw new UserError("Missing transaction id");
  if (!/^[A-Z]{3}$/.test(r.currency)) throw new UserError("Missing or invalid currency");
  if (Number.isNaN(r.occurred_at.getTime())) throw new UserError("Invalid date");
  const [click] = isUuid(r.click_id) ? await tx`select c.*, p.program_id from clicks c join products p on p.id = c.product_id where c.id = ${r.click_id!}` : [];
  const [ins] = await tx`insert into conversions (workspace_id, network, external_id, batch_id, click_id, program_id, product_id, site_id, content_id, campaign_id, attribution, status, sale_cents, commission_cents, currency, is_test, occurred_at)
    values (${ws}, ${network}, ${r.external_id}, ${o.batchId ?? null}, ${click?.id ?? null}, ${click?.program_id ?? null}, ${click?.product_id ?? null}, ${click?.site_id ?? null}, ${click?.content_id ?? null}, ${click?.campaign_id ?? null}, ${click ? "click_id" : "unattributed"}, ${status}, ${r.sale_cents}, ${r.commission_cents}, ${r.currency}, ${o.isTest ?? false}, ${r.occurred_at})
    on conflict (workspace_id, network, external_id) do nothing returning id`;
  if (ins) { await tx`insert into conversion_history (workspace_id, conversion_id, new_status, new_commission_cents) values (${ws}, ${ins.id}, ${status}, ${r.commission_cents})`; return "created" as const; }
  const [old] = await tx`select * from conversions where network = ${network} and external_id = ${r.external_id} for update`;
  if (old.is_test !== (o.isTest ?? false)) throw new UserError("A test conversion and a real one share this transaction id");
  if (old.status === status && old.commission_cents === r.commission_cents && old.sale_cents === r.sale_cents) return "unchanged" as const;
  await tx`update conversions set status = ${status}, commission_cents = ${r.commission_cents}, sale_cents = ${r.sale_cents}, updated_at = now() where id = ${old.id}`;
  await tx`insert into conversion_history (workspace_id, conversion_id, old_status, new_status, old_commission_cents, new_commission_cents) values (${ws}, ${old.id}, ${old.status}, ${status}, ${old.commission_cents}, ${r.commission_cents})`;
  if (status === "reversed" && old.status !== "reversed") await notify(tx, ws, { level: "warning", title: "Commission reversed", body: `${network} transaction ${r.external_id}`, href: "/app/revenue" });
  return "updated" as const;
}
export async function importConversions(tx: Tx, ws: string, actor: string, csv: string, o: { network: string; isTest: boolean }) {
  if (!o.network.trim()) throw new UserError("Name the network this report came from.");
  const rows = parseCsv(csv), errors: { line: number; error: string }[] = [], n = { created: 0, updated: 0, unchanged: 0 };
  const [b] = await tx`insert into import_batches (workspace_id, kind, source, is_test, created_by) values (${ws}, 'conversions', ${o.network}, ${o.isTest}, ${actor}) returning id`;
  for (const [i, r] of rows.entries()) {
    try {
      n[await tx.savepoint((sp) => upsertConversion(sp as Tx, ws, o.network, {
        external_id: r.transaction_id || r.external_id || r.order_id || r.action_id || r.id || "", click_id: r.click_id || r.subid || r.sub_id || r.subid1 || r.clickref || r.sid || null, status: r.status || "pending",
        sale_cents: cents(r.sale || r.sale_amount || r.amount) ?? 0, commission_cents: need(cents(r.commission || r.commission_amount || r.payout), "commission"), currency: (r.currency || "").toUpperCase(), occurred_at: new Date(r.date || r.occurred_at || r.transaction_date || r.event_date || ""),
      }, { batchId: b.id, isTest: o.isTest }))]++;
    } catch (e) { if (errors.length < 200) errors.push({ line: i + 2, error: messageOf(e) }); }
  }
  const failed = rows.length - n.created - n.updated - n.unchanged;
  await tx`update import_batches set rows_ok = ${n.created}, rows_updated = ${n.updated}, rows_failed = ${failed}, errors = ${json(tx, errors)} where id = ${b.id}`;
  await audit(tx, ws, actor, "conversions.import", b.id, { ...n, failed, network: o.network, test: o.isTest });
  if (n.created || n.updated) await emit(tx, ws, "conversions.imported", { batchId: b.id });
  return { ...n, failed, errors };
}
const need = (v: number | null, f: string) => { if (v == null) throw new UserError(`Missing ${f}`); return v; };

export async function recordPayout(tx: Tx, ws: string, actor: string, p: { network: string; reference: string; amountCents: number; currency: string; start: string; end: string }) {
  const [r] = await tx`insert into payouts (workspace_id, network, reference, amount_cents, currency, period_start, period_end) values (${ws}, ${p.network}, ${p.reference}, ${p.amountCents}, ${p.currency}, ${p.start}, ${p.end}) on conflict do nothing returning id`;
  if (!r) throw new UserError("That payout reference is already recorded.");
  await audit(tx, ws, actor, "payout.record", r.id, p);
}
/** Compares what each network paid with the commissions it reported as approved for the same dates. */
export const reconcile = (tx: Tx) => tx`
  select p.*, (select coalesce(sum(commission_cents), 0) from conversions c where c.network = p.network and c.currency = p.currency and not c.is_test and c.status in ('approved','paid') and c.occurred_at >= p.period_start and c.occurred_at < p.period_end + 1)::bigint as reported_cents
  from payouts p order by period_end desc limit 100`;
