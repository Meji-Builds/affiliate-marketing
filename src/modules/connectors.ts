import { createSign } from "node:crypto";
import { decrypt, encrypt } from "@/core/crypto";
import { json, type Tx } from "@/core/db";
import { AmbiguousError, PermanentError, UserError, messageOf } from "@/core/errors";
import { request, type HttpOptions } from "@/core/http";
import { audit } from "@/core/platform";
import { httpUrl } from "./util";

export type Field = { key: string; label: string; secret?: boolean; hint?: string };
export type Outgoing = { subject: string; text: string; link: string | null; imageUrl: string | null };
export type NetworkConversion = { external_id: string; click_id: string | null; status: string; sale_cents: number; commission_cents: number; currency: string; occurred_at: Date };
type C = Record<string, string>;
export type Connector = {
  label: string; group: "network" | "channel" | "seo";
  /** adapter: calls the provider's official API. import: data arrives by file. planned: not built. */
  support: "adapter" | "import" | "planned" | "test"; note: string; fields: Field[];
  test?: (c: C) => Promise<void>; send?: (c: C, m: Outgoing) => Promise<string>; conversions?: (c: C, from: Date, to: Date) => Promise<NetworkConversion[]>;
};

/** Raised on HTTP 429 so the caller can wait exactly as long as the platform asks. */
export class RateLimited extends Error { constructor(readonly retryAfterSec: number) { super(`Rate limited for ${retryAfterSec} seconds`); } }

async function api(url: string, o: HttpOptions & { json?: unknown } = {}, write = false) {
  const opts = o.json !== undefined ? { ...o, body: JSON.stringify(o.json), headers: { "content-type": "application/json", ...o.headers } } : o;
  let r;
  try { r = await request(url, { ...opts, maxRedirects: write ? 0 : 3 }); }
  catch (e) {
    // Connection refused or a DNS failure means nothing was sent. Anything later might have been.
    if (e instanceof PermanentError || !write || /ECONNREFUSED|ENOTFOUND|EAI_AGAIN/.test(messageOf(e) + ((e as any).code ?? ""))) throw e;
    throw new AmbiguousError(`No answer from ${new URL(url).host}. The post may have been published`);
  }
  if (r.status === 429) throw new RateLimited(Math.min(86_400, Number(r.headers["retry-after"]) || 900));
  if (r.status >= 500) throw new (write ? AmbiguousError : Error)(`${new URL(url).host} returned ${r.status}`);
  if (r.status >= 300) throw new PermanentError(`${new URL(url).host} refused the request (${r.status}): ${r.text.slice(0, 200)}`);
  return { body: r.text ? safeJson(r.text) : null, headers: r.headers };
}
const safeJson = (t: string) => { try { return JSON.parse(t); } catch { return null; } };
const bearer = (t: string) => ({ authorization: `Bearer ${t}` }), basic = (u: string, p: string) => ({ authorization: `Basic ${Buffer.from(`${u}:${p}`).toString("base64")}` });
const withLink = (m: Outgoing, max: number) => { const tail = m.link ? `\n\n${m.link}` : ""; return (m.text.length + tail.length > max ? m.text.slice(0, max - tail.length - 1).replace(/\s+\S*$/, "") + "…" : m.text) + tail; };
const got = (v: unknown, what: string) => { if (!v) throw new AmbiguousError(`The platform accepted the request but returned no ${what}`); return String(v); };
const toCents = (v: unknown) => { const n = Math.round(Number(v) * 100); if (!Number.isFinite(n)) throw new PermanentError(`Unexpected amount "${v}"`); return n; };
const token: Field = { key: "token", label: "Access token", secret: true };
const wpBase = (c: C) => { const u = httpUrl(c.url ?? ""); if (!u?.startsWith("https:")) throw new UserError("The WordPress address must start with https://"); return u.replace(/\/$/, ""); };
const imported = (label: string, note: string): Connector => ({ label, group: "network", support: "import", note, fields: [] });

export const CONNECTORS: Record<string, Connector> = {
  awin: {
    label: "Awin", group: "network", support: "adapter", note: "Pulls transactions from the Awin Publisher API. Send the click id as clickref.",
    fields: [{ key: "publisher", label: "Publisher ID" }, { ...token, label: "API token" }],
    test: async (c) => { await api("https://api.awin.com/accounts?type=publisher", { headers: bearer(c.token) }); },
    conversions: async (c, from, to) => {
      const out: NetworkConversion[] = [];
      // The API allows at most 31 days per request.
      for (let a = from.getTime(); a < to.getTime(); a += 30 * 864e5) {
        const f = (t: number) => new Date(t).toISOString().slice(0, 19), end = Math.min(to.getTime(), a + 30 * 864e5);
        const { body } = await api(`https://api.awin.com/publishers/${encodeURIComponent(c.publisher)}/transactions/?${new URLSearchParams({ startDate: f(a), endDate: f(end), timezone: "UTC" })}`, { headers: bearer(c.token), timeoutMs: 60_000, maxBytes: 50_000_000 });
        if (!Array.isArray(body)) throw new PermanentError("Awin returned an unexpected format");
        for (const t of body) out.push({ external_id: String(t.id), click_id: t.clickRefs?.clickRef ?? null, status: t.paidToPublisher ? "paid" : t.commissionStatus, sale_cents: toCents(t.saleAmount?.amount ?? 0), commission_cents: toCents(t.commissionAmount.amount), currency: t.commissionAmount.currency, occurred_at: new Date(t.transactionDate + (/Z|[+-]\d\d:/.test(t.transactionDate) ? "" : "Z")) });
      }
      return out;
    },
  },
  impact: {
    label: "Impact", group: "network", support: "adapter", note: "Pulls actions from the Impact partner API. Send the click id as SubId1.",
    fields: [{ key: "sid", label: "Account SID" }, { ...token, label: "Auth token" }],
    test: async (c) => { await api(`https://api.impact.com/Mediapartners/${encodeURIComponent(c.sid)}/Campaigns?PageSize=1`, { headers: { ...basic(c.sid, c.token), accept: "application/json" } }); },
    conversions: async (c, from, to) => {
      const out: NetworkConversion[] = []; const iso = (d: Date) => d.toISOString().slice(0, 19) + "Z";
      for (let page = 1; page <= 200; page++) {
        const { body } = await api(`https://api.impact.com/Mediapartners/${encodeURIComponent(c.sid)}/Actions?${new URLSearchParams({ ActionDateStart: iso(from), ActionDateEnd: iso(to), PageSize: "1000", Page: String(page) })}`, { headers: { ...basic(c.sid, c.token), accept: "application/json" }, timeoutMs: 60_000, maxBytes: 50_000_000 });
        if (!Array.isArray(body?.Actions)) throw new PermanentError("Impact returned an unexpected format");
        for (const a of body.Actions) out.push({ external_id: String(a.Id), click_id: a.SubId1 || null, status: a.State, sale_cents: toCents(a.Amount || 0), commission_cents: toCents(a.Payout), currency: a.Currency, occurred_at: new Date(a.EventDate) });
        if (page >= Number(body["@numpages"] ?? 1)) break;
      }
      return out;
    },
  },
  amazon: imported("Amazon Associates", "Import your earnings report. Links go straight to Amazon and stored prices are hidden, as its terms require."),
  cj: imported("CJ Affiliate", "Import a commission report. The API needs a CJ personal access token, and no adapter is built yet."),
  partnerstack: imported("PartnerStack", "Import a rewards export."), clickbank: imported("ClickBank", "Import a transactions export."), digistore24: imported("Digistore24", "Import a transactions export."), independent: imported("Independent program", "Import any CSV that has a transaction id, status, commission, currency and date."),

  test_channel: { label: "Test channel", group: "channel", support: "test", note: "Holds posts in the test outbox. Nothing is published.", fields: [] },
  telegram: {
    label: "Telegram", group: "channel", support: "adapter", note: "Posts to a channel your bot administers.", fields: [{ ...token, label: "Bot token" }, { key: "chat", label: "Channel", hint: "For example @mychannel" }],
    test: async (c) => { await api(`https://api.telegram.org/bot${tg(c.token)}/getChat?chat_id=${encodeURIComponent(c.chat)}`); },
    send: async (c, m) => got((await api(`https://api.telegram.org/bot${tg(c.token)}/sendMessage`, { method: "POST", json: { chat_id: c.chat, text: withLink(m, 4096) } }, true)).body?.result?.message_id, "message id"),
  },
  wordpress: {
    label: "WordPress", group: "channel", support: "adapter", note: "Creates posts through the WordPress REST API with an application password.", fields: [{ key: "url", label: "Site address", hint: "https://example.com" }, { key: "user", label: "Username" }, { ...token, label: "Application password" }],
    test: async (c) => { await api(`${wpBase(c)}/wp-json/wp/v2/users/me`, { headers: basic(c.user, c.token) }); },
    send: async (c, m) => got((await api(`${wpBase(c)}/wp-json/wp/v2/posts`, { method: "POST", headers: basic(c.user, c.token), json: { title: m.subject, content: withLink(m, 100_000), status: "publish" } }, true)).body?.id, "post id"),
  },
  facebook: {
    label: "Facebook Page", group: "channel", support: "adapter", note: "Needs a Page access token with pages_manage_posts, from an app Meta has reviewed.", fields: [{ key: "page", label: "Page ID" }, token, { key: "version", label: "Graph API version", hint: "For example v23.0" }],
    test: async (c) => { await api(`https://graph.facebook.com/${gv(c)}/${encodeURIComponent(c.page)}?fields=id`, { headers: bearer(c.token) }); },
    send: async (c, m) => got((await api(`https://graph.facebook.com/${gv(c)}/${encodeURIComponent(c.page)}/feed`, { method: "POST", headers: bearer(c.token), json: { message: m.text, ...(m.link ? { link: m.link } : {}) } }, true)).body?.id, "post id"),
  },
  x: {
    label: "X", group: "channel", support: "adapter", note: "Needs an OAuth 2.0 user token with tweet.write. X charges for API access.", fields: [token],
    test: async (c) => { await api("https://api.x.com/2/users/me", { headers: bearer(c.token) }); },
    // X counts every link as 23 characters.
    send: async (c, m) => got((await api("https://api.x.com/2/tweets", { method: "POST", headers: bearer(c.token), json: { text: withLink(m, 280 - 23 + (m.link?.length ?? 23)) } }, true)).body?.data?.id, "post id"),
  },
  linkedin: {
    label: "LinkedIn", group: "channel", support: "adapter", note: "Needs a token with w_member_social or w_organization_social.", fields: [{ key: "author", label: "Author URN", hint: "urn:li:person:… or urn:li:organization:…" }, token, { key: "version", label: "API version", hint: "YYYYMM" }],
    test: async (c) => { if (!/^urn:li:(person|organization):/.test(c.author)) throw new UserError("The author must be a LinkedIn person or organization URN"); await api("https://api.linkedin.com/v2/userinfo", { headers: bearer(c.token) }); },
    send: async (c, m) => got((await api("https://api.linkedin.com/rest/posts", { method: "POST", headers: { ...bearer(c.token), "linkedin-version": c.version, "x-restli-protocol-version": "2.0.0" }, json: { author: c.author, commentary: withLink(m, 3000).replace(/[\\|{}@\[\]()<>#*_~]/g, "\\$&"), visibility: "PUBLIC", distribution: { feedDistribution: "MAIN_FEED", targetEntities: [], thirdPartyDistributionChannels: [] }, lifecycleState: "PUBLISHED", isReshareDisabledByAuthor: false } }, true)).headers["x-restli-id"], "post id"),
  },
  pinterest: {
    label: "Pinterest", group: "channel", support: "adapter", note: "Creates pins. Each post needs an image and a public site address.", fields: [{ key: "board", label: "Board ID" }, token],
    test: async (c) => { await api(`https://api.pinterest.com/v5/boards/${encodeURIComponent(c.board)}`, { headers: bearer(c.token) }); },
    send: async (c, m) => { if (!m.imageUrl) throw new PermanentError("Pinterest posts need an image"); return got((await api("https://api.pinterest.com/v5/pins", { method: "POST", headers: bearer(c.token), json: { board_id: c.board, title: m.subject.slice(0, 100), description: m.text.slice(0, 800), link: m.link ?? undefined, media_source: { source_type: "image_url", url: m.imageUrl } } }, true)).body?.id, "pin id"); },
  },
  instagram: { label: "Instagram", group: "channel", support: "planned", note: "Not built. Publishing needs a Meta-reviewed app and a two-step media upload.", fields: [] },
  youtube: { label: "YouTube", group: "channel", support: "planned", note: "Not built. Uploads need Google OAuth and a video file.", fields: [] },

  search_console: {
    label: "Google Search Console", group: "seo", support: "adapter", note: "Imports search performance daily. Add the service account's email as a user on the property.", fields: [{ key: "property", label: "Property", hint: "sc-domain:example.com" }, { key: "site_id", label: "Website ID", hint: "Shown on the website's settings tab" }, { key: "token", label: "Service account JSON", secret: true }],
    test: async (c) => { await api(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(c.property)}`, { headers: bearer(await googleToken(c.token)) }); },
  },
  google_analytics: { label: "Google Analytics", group: "seo", support: "planned", note: "Not built. Built-in privacy-first analytics covers visits, clicks and page speed.", fields: [] },
};
const tg = (t: string) => { if (!/^\d+:[\w-]+$/.test(t)) throw new UserError("That does not look like a Telegram bot token"); return t; };
const gv = (c: C) => { if (!/^v\d+\.\d+$/.test(c.version ?? "")) throw new UserError("Enter a Graph API version such as v23.0"); return c.version; };

async function googleToken(sa: string) {
  const k = safeJson(sa); if (!k?.client_email || !k.private_key) throw new UserError("Paste the full service account JSON");
  const b = (o: object) => Buffer.from(JSON.stringify(o)).toString("base64url"), now = Math.floor(Date.now() / 1000);
  const head = `${b({ alg: "RS256", typ: "JWT" })}.${b({ iss: k.client_email, scope: "https://www.googleapis.com/auth/webmasters.readonly", aud: "https://oauth2.googleapis.com/token", iat: now, exp: now + 3600 })}`;
  let sig; try { sig = createSign("RSA-SHA256").update(head).sign(k.private_key, "base64url"); } catch { throw new UserError("The private key in that JSON is not valid"); }
  const { body } = await api("https://oauth2.googleapis.com/token", { method: "POST", headers: { "content-type": "application/x-www-form-urlencoded" }, body: new URLSearchParams({ grant_type: "urn:ietf:params:oauth:grant-type:jwt-bearer", assertion: `${head}.${sig}` }).toString() });
  return body.access_token as string;
}
export async function searchConsoleRows(c: C, from: string, to: string) {
  const t = await googleToken(c.token), out: { day: string; page: string; query: string; clicks: number; impressions: number; position: number }[] = [];
  for (let startRow = 0; startRow < 100_000; startRow += 25_000) {
    const { body } = await api(`https://www.googleapis.com/webmasters/v3/sites/${encodeURIComponent(c.property)}/searchAnalytics/query`, { method: "POST", headers: bearer(t), json: { startDate: from, endDate: to, dimensions: ["date", "page", "query"], rowLimit: 25_000, startRow }, timeoutMs: 60_000, maxBytes: 50_000_000 });
    const rows = body?.rows ?? []; for (const r of rows) out.push({ day: r.keys[0], page: r.keys[1], query: r.keys[2], clicks: r.clicks, impressions: r.impressions, position: r.position });
    if (rows.length < 25_000) break;
  }
  return out;
}

const ctx = (ws: string, id: string) => `integration:${ws}:${id}`;
export async function saveIntegration(tx: Tx, ws: string, actor: string, provider: string, label: string, values: C) {
  const d = CONNECTORS[provider];
  if (!d || !["adapter", "test"].includes(d.support)) throw new UserError("That integration cannot be connected.");
  for (const f of d.fields) if (!values[f.key]?.trim()) throw new UserError(`${f.label} is required.`);
  const config = Object.fromEntries(d.fields.filter((f) => !f.secret).map((f) => [f.key, values[f.key].trim()])), secrets = Object.fromEntries(d.fields.filter((f) => f.secret).map((f) => [f.key, values[f.key].trim()]));
  const [r] = await tx`insert into integrations (workspace_id, provider, label, config, status) values (${ws}, ${provider}, ${label.trim() || d.label}, ${json(tx, config)}, ${d.support === "test" ? "connected" : "untested"})
    on conflict (workspace_id, provider, label) do update set config = excluded.config, status = excluded.status, last_error = null returning id`;
  await tx`update integrations set secret_enc = ${encrypt(JSON.stringify(secrets), ctx(ws, r.id))} where id = ${r.id}`;
  await audit(tx, ws, actor, "integration.save", r.id, { provider });
  return r.id as string;
}
export const credentials = (ws: string, i: { id: string; config: unknown; secret_enc: string | null }): C => ({ ...(i.config as C), ...(i.secret_enc ? JSON.parse(decrypt(i.secret_enc, ctx(ws, i.id))) : {}) });
