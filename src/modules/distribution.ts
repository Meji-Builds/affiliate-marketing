import { json, system, tenant, type Tx } from "@/core/db";
import { AmbiguousError, PermanentError, UserError, messageOf } from "@/core/errors";
import { audit, entitlements, notify } from "@/core/platform";
import { enqueue } from "@/core/queue";
import { stopReason } from "@/core/policy";
import { env } from "@/core/env";
import { CONNECTORS, credentials, RateLimited, saveIntegration, searchConsoleRows } from "./connectors";
import { sendEmail, sendPlatformEmail } from "./email";
import { saveSearchRows } from "./seo";
import { siteUrl } from "./sites";
import { upsertConversion } from "./tracking";
import { isUuid } from "./util";

const LIMIT: Record<string, number> = { x: 250, telegram: 900, linkedin: 1300, facebook: 1300, pinterest: 480, wordpress: 5000, newsletter: 6000, test_channel: 900 };
/** Rewrites one article into a channel-sized post from its own summary and opening. No model needed, nothing new is claimed. */
export function adapt(channel: string, c: { title: string; meta_description: string; body_md: string }) {
  const max = LIMIT[channel] ?? 900, plain = c.body_md.replace(/\[\[[^\]]*\]\]/g, "").replace(/^\|.*$/gm, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1"), first = plain.split(/\n\n+/).find((p) => p.trim() && !p.startsWith("#")) ?? "";
  const points = [...plain.matchAll(/^## (.+)$/gm)].map((m) => m[1]).slice(0, 4);
  let t = channel === "x" ? `${c.title}\n\n${c.meta_description}` : `${c.title}\n\n${first.trim()}`;
  if (["linkedin", "facebook", "newsletter", "wordpress"].includes(channel) && points.length) t += `\n\nInside:\n${points.map((p) => `• ${p}`).join("\n")}`;
  const ad = "\n\nThe page contains affiliate links."; // disclosed at the point of the recommendation, not only on the page
  return (t.length + ad.length > max ? t.slice(0, max - ad.length - 1).replace(/\s+\S*$/, "") + "…" : t) + ad;
}
export async function draftPost(tx: Tx, ws: string, actor: string, i: { channel: string; integrationId?: string | null; siteId?: string | null; contentId?: string | null; campaignId?: string | null; mediaId?: string | null; subject?: string; body?: string; segment?: string | null }) {
  const [c] = i.contentId ? await tx`select * from contents where id = ${i.contentId}` : [];
  if (i.contentId && c?.stage !== "published") throw new UserError("Publish the content before promoting it.");
  const siteId = i.siteId ?? c?.site_id ?? null, [site] = siteId ? await tx`select * from sites where id = ${siteId}` : [];
  const body = i.body?.trim() || (c ? adapt(i.channel, c as any) : "");
  if (!body) throw new UserError("Write the post, or choose content to promote.");
  if (/\/go\/[\w-]+|[?&](tag|irclickid|affid)=/i.test(body)) throw new UserError("Link to your own page, not straight to an affiliate link. Many programs forbid direct links in posts and email.");
  let link: string | null = null;
  if (site) {
    const [camp] = i.campaignId ? await tx`select utm_campaign from campaigns where id = ${i.campaignId}` : [];
    const u = new URL(`${siteUrl(site as any)}/${c ? `${c.slug}/` : ""}`); u.searchParams.set("utm_source", i.channel); u.searchParams.set("utm_medium", i.channel === "newsletter" ? "email" : "social"); if (camp) u.searchParams.set("utm_campaign", camp.utm_campaign); link = u.href;
  }
  const [p] = await tx`insert into posts (workspace_id, integration_id, channel, site_id, content_id, campaign_id, media_id, subject, body, link_url, segment_tag, created_by)
    values (${ws}, ${i.integrationId ?? null}, ${i.channel}, ${siteId}, ${i.contentId ?? null}, ${i.campaignId ?? null}, ${i.mediaId ?? null}, ${i.subject?.trim() || c?.title || ""}, ${body}, ${link}, ${i.segment || null}, ${actor}) returning id`;
  return p.id as string;
}
export async function schedulePost(tx: Tx, ws: string, actor: string, id: string, at: Date | null) {
  const [p] = await tx`select * from posts where id = ${id} for update`;
  if (!p) throw new UserError("Post not found", 404);
  if (!["draft", "awaiting_approval", "scheduled"].includes(p.status)) throw new UserError(`This post is already ${p.status}.`);
  if (p.channel !== "newsletter") {
    const [i] = p.integration_id ? await tx`select status, provider from integrations where id = ${p.integration_id}` : [];
    if (!i) throw new UserError("Connect this channel first.");
    if (i.status !== "connected") throw new UserError("Test the channel connection before scheduling posts to it.");
  } else if (!p.site_id) throw new UserError("Choose which website's subscribers should get this.");
  const when = at ?? new Date();
  await tx`update posts set status = 'scheduled', scheduled_at = ${when}, error = null where id = ${id}`;
  await enqueue(tx, ws, "post.send", { postId: id }, { runAfter: when, dedupe: `post:${id}:${when.getTime()}`, priority: 60, maxAttempts: 6 });
  await audit(tx, ws, actor, "post.schedule", id, { at: when, channel: p.channel });
}
export async function cancelPost(tx: Tx, ws: string, actor: string, id: string) {
  const r = await tx`update posts set status = 'canceled' where id = ${id} and status in ('draft','scheduled','awaiting_approval') returning 1`;
  if (!r.length) throw new UserError("This post can no longer be canceled.");
  await audit(tx, ws, actor, "post.cancel", id);
}

/**
 * Sends one post at most once. The row moves to "sending" and commits before the network call. If a crash or
 * timeout leaves it there, the outcome is unknown, so it is reported for a person to check and never re-sent.
 */
export async function sendPost(ws: string, postId: string): Promise<{ status: string; retryAt?: Date }> {
  const p = await tenant(ws, async (tx) => {
    const [r] = await tx`select p.*, i.secret_enc, i.config, i.provider, i.status as istatus, m.hash from posts p left join integrations i on i.id = p.integration_id left join media m on m.id = p.media_id where p.id = ${postId} for update of p`;
    if (!r) return null;
    if (r.status === "sending" && r.channel !== "newsletter") { await finish(tx, ws, r, "unknown", { error: "The worker stopped while sending. Check the channel before sending it again." }); return null; }
    if (!["scheduled", "sending"].includes(r.status) || r.scheduled_at > new Date()) return null;
    const stop = await stopReason(tx, ws); if (stop) throw new Error(stop);
    if (r.campaign_id) { const [c] = await tx`select status from campaigns where id = ${r.campaign_id}`; if (c?.status !== "active") { await tx`update posts set status = 'draft', error = 'The campaign is paused' where id = ${postId}`; return null; } }
    await tx`update posts set status = 'sending' where id = ${postId}`;
    return r;
  });
  if (!p) return { status: "skipped" };
  const done = (status: string, o: object = {}) => tenant(ws, (tx) => finish(tx, ws, p, status, o));
  if (p.channel === "newsletter") return sendNewsletter(ws, p);
  try {
    const m = { subject: p.subject, text: p.body, link: p.link_url, imageUrl: p.hash ? `${env.appUrl}/media/${p.hash}` : null };
    if (p.provider === "test_channel") {
      const [o] = await tenant(ws, (tx) => tx`insert into outbox_messages (workspace_id, channel, recipient, subject, body) values (${ws}, 'test_channel', 'test', ${m.subject}, ${m.text + (m.link ? `\n\n${m.link}` : "")}) returning id`);
      await done("sent", { external_id: o.id, is_test: true });
    } else {
      const d = CONNECTORS[p.provider]; if (!d?.send) throw new PermanentError("This channel cannot publish");
      await done("sent", { external_id: await d.send(credentials(ws, { id: p.integration_id, config: p.config, secret_enc: p.secret_enc }), m) });
    }
    return { status: "sent" };
  } catch (e) {
    if (e instanceof RateLimited) {
      const at = new Date(Date.now() + e.retryAfterSec * 1000);
      await tenant(ws, async (tx) => { await tx`update posts set status = 'scheduled', scheduled_at = ${at}, error = ${`Waiting: ${e.message}`} where id = ${postId}`; await enqueue(tx, ws, "post.send", { postId }, { runAfter: at, dedupe: `post:${postId}:${at.getTime()}` }); });
      return { status: "scheduled", retryAt: at };
    }
    if (e instanceof AmbiguousError) { await done("unknown", { error: messageOf(e) }); return { status: "unknown" }; }
    if (e instanceof PermanentError) { await done("failed", { error: messageOf(e) }); return { status: "failed" }; }
    // Nothing was sent (for example the connection was refused), so a retry is safe.
    await tenant(ws, (tx) => tx`update posts set status = 'scheduled', error = ${messageOf(e)} where id = ${postId}`);
    throw e;
  }
}
async function finish(tx: Tx, ws: string, p: any, status: string, o: { external_id?: string; error?: string; is_test?: boolean; stats?: object }) {
  await tx`update posts set status = ${status}, sent_at = ${status === "sent" ? new Date() : null}, external_id = ${o.external_id ?? null}, error = ${o.error ?? null}, is_test = ${o.is_test ?? false}, stats = ${json(tx, o.stats ?? {})} where id = ${p.id}`;
  if (status !== "sent") await notify(tx, ws, { level: "warning", title: status === "unknown" ? "Check whether a post was published" : "A post was not published", body: `${p.channel}: ${o.error ?? ""}`, href: "/app/campaigns" });
}
async function sendNewsletter(ws: string, p: any) {
  const { subs, site } = await tenant(ws, async (tx) => ({
    site: (await tx`select name, publisher from sites where id = ${p.site_id}`)[0],
    subs: await tx`select id, email, token from subscribers where site_id = ${p.site_id} and status = 'active' and (${p.segment_tag}::text is null or ${p.segment_tag} = any(tags)) and not exists (select 1 from email_sends e where e.post_id = ${p.id} and e.subscriber_id = subscribers.id) order by id`,
  }));
  let test = false;
  for (const s of subs) {
    // Re-check consent and the stop switch immediately before every message.
    const go = await tenant(ws, async (tx) => { const stop = await stopReason(tx, ws); if (stop) throw new Error(stop); return (await tx`insert into email_sends (workspace_id, post_id, subscriber_id) select ${ws}, ${p.id}, id from subscribers where id = ${s.id} and status = 'active' on conflict do nothing returning 1`).length > 0; });
    if (!go) continue;
    const unsub = `${env.appUrl}/unsubscribe?token=${s.token}`; let st = "sent", ext: string | null = null;
    try {
      const r = await sendEmail({ to: s.email, subject: p.subject, text: `${p.body}${p.link_url ? `\n\n${p.link_url}` : ""}\n\n--\n${site.publisher || site.name}\nUnsubscribe: ${unsub}`, workspaceId: ws, idempotencyKey: `${p.id}:${s.id}`, headers: { "List-Unsubscribe": `<${env.appUrl}/api/public/unsubscribe?token=${s.token}>`, "List-Unsubscribe-Post": "List-Unsubscribe=One-Click" } });
      ext = r.id; test ||= r.test;
    } catch (e) { st = e instanceof AmbiguousError ? "unknown" : "failed"; }
    await tenant(ws, (tx) => tx`update email_sends set status = ${st}, external_id = ${ext} where post_id = ${p.id} and subscriber_id = ${s.id}`);
  }
  return tenant(ws, async (tx) => {
    await tx`update email_sends set status = 'unknown' where post_id = ${p.id} and status = 'sending'`;
    const [n] = await tx`select count(*) filter (where status = 'sent')::int as sent, count(*) filter (where status = 'failed')::int as failed, count(*) filter (where status = 'unknown')::int as unknown from email_sends where post_id = ${p.id}`;
    await finish(tx, ws, p, n.sent || !n.failed ? "sent" : "failed", { is_test: test, stats: n, error: n.failed || n.unknown ? `${n.failed} failed, ${n.unknown} uncertain` : undefined });
    return { status: "sent" };
  });
}

export async function subscribe(siteId: string, email: string, consent: { ip: string; text: string }) {
  if (!isUuid(siteId) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email) || email.length > 254) throw new UserError("Enter a valid email address.");
  const [s] = await system()`select workspace_id, name from sites where id = ${siteId} and status = 'live'`;
  if (!s) throw new UserError("This form is not active.");
  const [r] = await tenant(s.workspace_id, (tx) => tx`insert into subscribers (workspace_id, site_id, email, consent) values (${s.workspace_id}, ${siteId}, ${email.trim()}, ${json(tx, { ...consent, at: new Date().toISOString() })})
    on conflict (site_id, email) do update set status = case when subscribers.status = 'active' then 'active' else 'pending' end, consent = case when subscribers.status = 'active' then subscribers.consent else excluded.consent end returning token, status`);
  if (r.status === "pending") await sendPlatformEmail(email.trim(), `Confirm your subscription to ${s.name}`, `Confirm that you want emails from ${s.name}:\n\n${env.appUrl}/confirm?token=${r.token}\n\nIf you did not ask for this, ignore this message.`, s.workspace_id);
}
export async function setSubscription(token: string, to: "active" | "unsubscribed") {
  const [r] = to === "active"
    ? await system()`update subscribers set status = 'active', confirmed_at = coalesce(confirmed_at, now()) where token = ${token} and status in ('pending','active') returning (select name from sites where id = site_id) as site`
    : await system()`update subscribers set status = 'unsubscribed', unsubscribed_at = now() where token = ${token} returning (select name from sites where id = site_id) as site`;
  return (r?.site as string) ?? null;
}

export async function testIntegration(ws: string, id: string) {
  const i = await tenant(ws, async (tx) => (await tx`select * from integrations where id = ${id}`)[0]); if (!i) throw new UserError("Integration not found", 404);
  const d = CONNECTORS[i.provider]; let error: string | null = null;
  try { await d.test?.(credentials(ws, i as any)); } catch (e) { error = messageOf(e); }
  await tenant(ws, (tx) => tx`update integrations set status = ${error ? "error" : "connected"}, last_error = ${error}, last_checked_at = now() where id = ${id}`);
  return { ok: !error, error };
}
/** Pulls the last 60 days of network transactions, so late approvals and reversals are picked up. */
export async function syncIntegration(ws: string, id: string) {
  const i = await tenant(ws, async (tx) => (await tx`select * from integrations where id = ${id} and status = 'connected'`)[0]); if (!i) return { skipped: true };
  const c = credentials(ws, i as any), d = CONNECTORS[i.provider];
  if (i.provider === "search_console") {
    const f = (n: number) => new Date(Date.now() - n * 864e5).toISOString().slice(0, 10), rows = await searchConsoleRows(c, f(10), f(1));
    if (!isUuid(c.site_id)) throw new PermanentError("The Website ID for Search Console is not valid");
    return { rows: await tenant(ws, (tx) => saveSearchRows(tx, ws, c.site_id, rows)) };
  }
  if (!d.conversions) return { skipped: true };
  const rows = await d.conversions(c, new Date(Date.now() - 60 * 864e5), new Date()), n = { created: 0, updated: 0, unchanged: 0 };
  await tenant(ws, async (tx) => { for (const r of rows) n[await upsertConversion(tx, ws, i.provider, r)]++; await tx`update integrations set last_checked_at = now(), last_error = null where id = ${id}`; });
  return n;
}
export { saveIntegration, entitlements };
