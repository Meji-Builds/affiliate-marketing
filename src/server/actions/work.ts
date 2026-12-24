"use server";
import { json } from "@/core/db";
import { UserError } from "@/core/errors";
import { audit } from "@/core/platform";
import { sha256 } from "@/core/crypto";
import { enqueue } from "@/core/queue";
import { act, csvIn, moneyIn, num, opt, str } from "@/server/ctx";
import { decideApproval, attempt } from "@/modules/actions";
import { importCatalog, importKeywords, saveProduct, saveProgram } from "@/modules/catalog";
import { createNiche, discover, rescore, setNicheProducts } from "@/modules/opportunities";
import { approveContent, createContent, editContent, retryContent, unpublish, type Kind } from "@/modules/content";
import { createSite, deploy, restoreContent, rollback, setSiteProducts, TEMPLATES } from "@/modules/sites";
import type { HomeBlock } from "@/modules/sites/render";
import { importSearchMetrics } from "@/modules/seo";
import { createExperiment, startExperiment, stopExperiment } from "@/modules/experiments";
import { importConversions, recordPayout } from "@/modules/tracking";
import { list, cents } from "@/modules/csv";
import { httpUrl } from "@/modules/util";

const summary = (r: { created?: number; imported?: number; updated?: number; unchanged?: number; failed: number }) => [r.created != null && `${r.created} added`, r.imported != null && `${r.imported} imported`, r.updated ? `${r.updated} updated` : 0, r.unchanged ? `${r.unchanged} unchanged` : 0, r.failed ? `${r.failed} failed` : 0].filter(Boolean).join(", ");
const ids = (f: FormData, k: string) => f.getAll(k).map(String).filter(Boolean);

// Overview, approvals, notifications, proposals
export const dismissOnboarding = async () => act("editor", async (tx, c) => { await tx`update workspaces set onboarding_dismissed = true where id = ${c.workspaceId}`; });
export const decide = async (id: string, ok: boolean) => act("editor", async (tx, c) => { await decideApproval(tx, c.workspaceId, c.actor, id, ok); return ok ? "Approved" : "Rejected"; });
export const readAll = async () => act("viewer", async (tx) => { await tx`update notifications set read_at = now() where read_at is null`; });
export const settleProposal = async (id: string, status: "accepted" | "dismissed") => act("editor", async (tx, c) => {
  const [p] = await tx`update proposals set status = ${status}, decided_at = now() where id = ${id} and status = 'open' returning title`; if (!p) throw new UserError("This was already decided.");
  await audit(tx, c.workspaceId, c.actor, `proposal.${status}`, id, { title: p.title }); return status === "accepted" ? "Marked as done" : "Dismissed. It will not come back for 30 days.";
});

// Opportunities
export const newNiche = async (f: FormData) => act("editor", async (tx, c) => { const id = await createNiche(tx, c.workspaceId, c.actor, { name: str(f, "name"), category: str(f, "category"), audience: str(f, "audience"), country: str(f, "country") || undefined, seasonality: null, contentCostCents: moneyIn(f, "cost"), productIds: ids(f, "products") }); return { redirect: `/app/opportunities/${id}` }; });
export const findNiches = async () => act("editor", async (tx, c) => { const r = await discover(tx, c.workspaceId, c.actor); return r.length ? `${r.length} added from your product categories` : "No new category has two or more available products."; });
export const score = async (id: string) => act("editor", async (tx) => { await rescore(tx, id); return "Score updated"; });
export const setNicheStatus = async (id: string, status: "candidate" | "selected" | "rejected") => act("editor", async (tx, c) => { await tx`update niches set status = ${status} where id = ${id}`; await audit(tx, c.workspaceId, c.actor, "niche.status", id, { status }); });
export const editNiche = async (id: string, f: FormData) => act("editor", async (tx, c) => {
  const s = num(f, "seasonality"); if (s != null && (s < 0 || s > 100)) throw new UserError("Seasonality must be between 0 and 100.");
  await tx`update niches set audience = ${str(f, "audience")}, country = ${str(f, "country") || "US"}, seasonality = ${s == null ? null : s / 100}, content_cost_cents = ${moneyIn(f, "cost")} where id = ${id}`;
  await setNicheProducts(tx, c.workspaceId, id, ids(f, "products")); await rescore(tx, id); return "Saved and rescored";
});
export const addKeywords = async (id: string, f: FormData) => act("editor", async (tx, c) => { const r = await importKeywords(tx, c.workspaceId, c.actor, id, await csvIn(f), str(f, "source") || "import", f.get("verified") === "yes"); await rescore(tx, id); if (!r.imported) throw new UserError(`No keyword was imported. Line ${r.errors[0]?.line}: ${r.errors[0]?.error}`); return summary(r) + (r.errors[0] ? `. First problem, line ${r.errors[0].line}: ${r.errors[0].error}` : ""); });

// Catalog
export const uploadCatalog = async (f: FormData) => act("editor", async (tx, c) => { const r = await importCatalog(tx, c.workspaceId, c.actor, await csvIn(f), { source: str(f, "source") || "import", verified: f.get("verified") === "yes" }); if (!r.created && !r.updated) throw new UserError(`No product was imported. Line ${r.errors[0]?.line}: ${r.errors[0]?.error}`); return summary(r); });
export const editProgram = async (f: FormData) => act("editor", async (tx, c) => { const rr = num(f, "reversal"); await saveProgram(tx, c.workspaceId, c.actor, { network: str(f, "network"), name: str(f, "name"), commission_type: str(f, "commission_type"), commission_value: num(f, "commission"), recurring: f.get("recurring") === "yes", recurring_months: num(f, "recurring_months"), cookie_days: num(f, "cookie_days"), epc_cents: moneyIn(f, "epc"), reversal_rate: rr == null ? null : rr / 100, redirect_allowed: f.get("redirect") === "yes", email_allowed: f.get("email") === "yes", social_allowed: f.get("social") === "yes", subid_param: opt(f, "subid"), restrictions: opt(f, "restrictions"), source_url: opt(f, "source_url"), verified: f.get("verified") === "yes" }); return "Program saved"; });
export const editProduct = async (id: string | null, f: FormData) => act("editor", async (tx, c) => {
  const [g] = await tx`select id from programs where id = ${str(f, "program") || null}`; if (!g) throw new UserError("Choose an affiliate program.");
  const r = await saveProduct(tx, c.workspaceId, c.actor, g.id, { name: str(f, "name"), affiliate_url: str(f, "affiliate_url"), homepage_url: opt(f, "homepage_url"), category: str(f, "category"), description: str(f, "description"), price_cents: cents(str(f, "price")), currency: (str(f, "currency") || "USD").toUpperCase(), price_period: str(f, "price_period") || "month", price_per_seat: f.get("per_seat") === "yes", free_plan: f.get("free_plan") === "yes", max_seats: num(f, "max_seats"),
    features: list(str(f, "features").replace(/\n/g, ";")), strengths: list(str(f, "strengths").replace(/\n/g, ";")), limitations: list(str(f, "limitations").replace(/\n/g, ";")), platforms: list(str(f, "platforms").replace(/\n/g, ";")), rating: num(f, "rating"), rating_count: num(f, "rating_count"), rating_source: opt(f, "rating_source"), image_url: opt(f, "image_url"), source_url: opt(f, "source_url"), verified: f.get("verified") === "yes", available: f.get("available") === "yes" }, id ?? undefined);
  return id ? "Saved" : { redirect: `/app/products/${r.id}`, message: r.created ? "Product added" : "A product with this name existed, so it was updated" };
});

// Websites
export const newSite = async (f: FormData) => act("editor", async (tx, c) => { const niche = opt(f, "niche"); let p = ids(f, "products"); if (!p.length && niche) p = (await tx`select product_id from niche_products where niche_id = ${niche}`).map((r) => r.product_id); const id = await createSite(tx, c.workspaceId, c.actor, { name: str(f, "name"), tagline: str(f, "tagline"), nicheId: niche, productIds: p, template: str(f, "template") || "editorial", publisher: str(f, "publisher"), contactEmail: opt(f, "contact") }); return { redirect: `/app/websites/${id}`, message: "Website created. It is a draft until you deploy it." }; });
export const deploySite = async (id: string, f?: FormData) => act("editor", async (tx, c) => { const r = await deploy(tx, c.workspaceId, c.actor, id, f ? str(f, "note").slice(0, 200) : ""); const w = r.audit.issues.length; return `Release ${r.number} is live with ${r.audit.pages} pages${w ? `, ${w} warning${w > 1 ? "s" : ""} to review` : ""}.`; });
export const rollbackSite = async (id: string, release: string) => act("editor", async (tx, c) => { await rollback(tx, c.workspaceId, c.actor, id, release); return "The chosen release is live again."; });
export const restoreSite = async (id: string, release: string) => act("editor", async (tx, c) => { await restoreContent(tx, c.workspaceId, c.actor, id, release); const q = await tx`select id from contents where site_id = ${id} and stage = 'fact_check' and checks = '{}'`; for (const x of q) await enqueue(tx, c.workspaceId, "content.advance", { contentId: x.id }); return `Settings restored. ${q.length} article${q.length === 1 ? "" : "s"} returned to drafts and will be checked again.`; });
export const pauseSite = async (id: string, pause: boolean) => act("admin", async (tx, c) => { await tx`update sites set status = case when ${pause} then 'paused' when live_release_id is null then 'draft' else 'live' end where id = ${id}`; await audit(tx, c.workspaceId, c.actor, pause ? "site.pause" : "site.resume", id); return pause ? "The website is offline." : "The website is back online."; });
export const deleteSite = async (id: string, f: FormData) => act("admin", async (tx, c) => { const [s] = await tx`select name from sites where id = ${id}`; if (!s) throw new UserError("Website not found"); if (str(f, "confirm") !== s.name) throw new UserError("Type the website's name exactly to delete it."); await tx`update sites set live_release_id = null where id = ${id}`; await tx`delete from sites where id = ${id}`; await audit(tx, c.workspaceId, c.actor, "site.delete", id, { name: s.name }); return { message: "Website deleted", redirect: "/app/websites" }; });
export const saveSite = async (id: string, f: FormData) => act("editor", async (tx, c) => {
  const accent = str(f, "accent"); if (!/^#[0-9a-f]{6}$/i.test(accent)) throw new UserError("Choose an accent colour.");
  const lum = [1, 3, 5].map((i) => parseInt(accent.slice(i, i + 2), 16) / 255).map((v) => (v <= 0.03928 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4)), L = 0.2126 * lum[0] + 0.7152 * lum[1] + 0.0722 * lum[2];
  if (1.05 / (L + 0.05) < 4.5) throw new UserError("That colour is too light for white button text. Choose a darker one.");
  if (!str(f, "name")) throw new UserError("Name the website."); if (!(str(f, "template") in TEMPLATES)) throw new UserError("Choose a template.");
  await tx`update sites set name = ${str(f, "name").slice(0, 80)}, tagline = ${str(f, "tagline").slice(0, 200)}, template = ${str(f, "template")}, publisher = ${str(f, "publisher").slice(0, 120)}, contact_email = ${opt(f, "contact")}, language = ${str(f, "language") || "en"}, robots_extra = ${str(f, "robots").slice(0, 2000)}, voice = ${json(tx, { tone: str(f, "tone").slice(0, 500), avoid: str(f, "avoid").slice(0, 500) })}, theme = theme || ${json(tx, { accent })} where id = ${id}`;
  await audit(tx, c.workspaceId, c.actor, "site.settings", id); return "Saved. Deploy to publish the change.";
});
export const saveSiteProducts = async (id: string, f: FormData) => act("editor", async (tx, c) => { const p = ids(f, "products"); if (!p.length) throw new UserError("Keep at least one product."); await setSiteProducts(tx, c.workspaceId, id, p); return "Saved. Deploy to publish the change."; });
const BLOCKS = ["hero", "featured", "latest", "categories", "quiz", "newsletter", "text"];
export const saveHome = async (id: string, blocks: HomeBlock[]) => act("editor", async (tx, c) => {
  if (!Array.isArray(blocks) || blocks.length > 20 || blocks.some((b) => !BLOCKS.includes(b.type))) throw new UserError("The page layout is not valid."); if (blocks.filter((b) => b.type === "hero").length !== 1) throw new UserError("Keep exactly one header block.");
  await tx`update sites set theme = theme || ${json(tx, { home: blocks.map((b) => ({ type: b.type, title: String(b.title ?? "").slice(0, 160), text: String(b.text ?? "").slice(0, 4000) })) })} where id = ${id}`; await audit(tx, c.workspaceId, c.actor, "site.home", id); return "Layout saved. Deploy to publish it.";
});

// Content
export const newContent = async (f: FormData) => act("editor", async (tx, c) => { const at = str(f, "scheduled"); const id = await createContent(tx, c.workspaceId, c.actor, { siteId: str(f, "site"), kind: str(f, "kind") as Kind, title: str(f, "title") || undefined, keyword: str(f, "keyword") || undefined, productIds: ids(f, "products"), brief: str(f, "brief"), language: str(f, "language") || undefined, scheduledAt: at ? new Date(at + "Z") : null }); return { redirect: `/app/content/${id}` }; });
export const saveContent = async (id: string, revision: number, f: FormData) => act("editor", async (tx, c) => { await editContent(tx, c.workspaceId, c.actor, id, { title: str(f, "title"), body_md: String(f.get("body") ?? ""), meta_title: str(f, "meta_title"), meta_description: str(f, "meta_description"), baseRevision: revision }); return "Saved. The checks are running again."; });
export const retry = async (id: string) => act("editor", async (tx, c) => { await retryContent(tx, c.workspaceId, id); return "The checks are running again."; });
export const approve = async (id: string, revision: number, publish: boolean) => act("editor", async (tx, c) => {
  const [x] = await tx`select revision, site_id from contents where id = ${id}`; if (x?.revision !== revision) throw new UserError("This changed since you opened it. Reload and review it again.");
  const r = await approveContent(tx, c.workspaceId, c.actor, id); if (!r.live) return "Approved. It will be published at the scheduled time.";
  if (!publish) return "Approved. It goes live with the next deployment."; const d = await deploy(tx, c.workspaceId, c.actor, x.site_id, "Content published"); return `Published in release ${d.number}.`;
});
export const takeDown = async (id: string) => act("editor", async (tx, c) => { const [x] = await tx`select site_id from contents where id = ${id}`; await unpublish(tx, c.workspaceId, c.actor, id); const [s] = await tx`select live_release_id from sites where id = ${x.site_id}`; if (s.live_release_id) await deploy(tx, c.workspaceId, c.actor, x.site_id, "Content withdrawn"); return "The page is no longer on the website."; });
export const requestPublish = async (id: string) => act("editor", async (tx, c) => { const [x] = await tx`select title, revision, stage from contents where id = ${id}`; if (x?.stage !== "approval") throw new UserError("The article has not passed every check."); const o = await attempt(tx, c.workspaceId, c.actor, "content.publish", `Publish "${x.title}"`, { contentId: id, revision: x.revision }); return o.state === "done" ? "Published" : "Sent for approval"; });
export const deleteContent = async (id: string) => act("editor", async (tx, c) => { const [x] = await tx`delete from contents where id = ${id} and stage <> 'published' returning title`; if (!x) throw new UserError("Take the page down before deleting it."); await audit(tx, c.workspaceId, c.actor, "content.delete", id, { title: x.title }); return { message: "Deleted", redirect: "/app/content" }; });
export const schedule = async (id: string, f: FormData) => act("editor", async (tx) => { const at = str(f, "at"); await tx`update contents set scheduled_at = ${at ? new Date(at + "Z") : null} where id = ${id} and stage <> 'published'`; return at ? "Scheduled. It publishes at that time if it is approved." : "Schedule removed"; });

// Media
const SIG: [string, (b: Buffer) => boolean][] = [["image/png", (b) => b.subarray(0, 8).equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))], ["image/jpeg", (b) => b[0] === 0xff && b[1] === 0xd8 && b[2] === 0xff], ["image/webp", (b) => b.toString("latin1", 0, 4) === "RIFF" && b.toString("latin1", 8, 12) === "WEBP"], ["image/gif", (b) => /^GIF8[79]a/.test(b.toString("latin1", 0, 6))]];
export const uploadMedia = async (f: FormData) => act("editor", async (tx, c) => {
  const file = f.get("file"); if (!(file instanceof File) || !file.size) throw new UserError("Choose an image."); if (file.size > 5_000_000) throw new UserError("Images can be up to 5 MB."); const alt = str(f, "alt"); if (!alt) throw new UserError("Describe the image, for people who cannot see it.");
  const b = Buffer.from(await file.arrayBuffer()), mime = SIG.find(([, t]) => t(b))?.[0]; if (!mime) throw new UserError("Use a PNG, JPEG, WebP or GIF image."); const hash = sha256(b);
  const [{ used }] = await tx`select coalesce(sum(size), 0)::bigint as used from media`; if (used + b.length > 1_000_000_000) throw new UserError("The media library is full (1 GB). Delete images you no longer use.");
  await tx`insert into blobs (workspace_id, hash, bytes) values (${c.workspaceId}, ${hash}, ${b}) on conflict do nothing`;
  await tx`insert into media (workspace_id, name, mime, hash, size, alt, origin) values (${c.workspaceId}, ${file.name.slice(0, 200)}, ${mime}, ${hash}, ${b.length}, ${alt.slice(0, 300)}, 'upload')`; return "Image added";
});
export const deleteMedia = async (id: string) => act("editor", async (tx) => { if ((await tx`select 1 from contents where body_md like ${`%media:${id}%`} limit 1`).length) throw new UserError("An article uses this image. Remove it there first."); await tx`delete from media where id = ${id}`; return "Image deleted"; });

// Search data, links, experiments, revenue
export const uploadSearch = async (site: string, f: FormData) => act("editor", async (tx, c) => `${await importSearchMetrics(tx, c.workspaceId, site, await csvIn(f))} rows imported`);
export const checkLinks = async () => act("editor", async (tx, c) => { const r = await tx`select id from products where available`; let n = 0; const d = new Date().toISOString().slice(0, 13); for (const p of r) if (await enqueue(tx, c.workspaceId, "link.check", { productId: p.id }, { dedupe: `check:${p.id}:${d}` })) n++; return n ? `Checking ${n} product link${n > 1 ? "s" : ""}. Results appear here as they finish.` : "These links were already checked in the last hour."; });
export const setGeo = async (id: string, f: FormData) => act("editor", async (tx) => { const o: Record<string, string> = {}; for (const line of str(f, "geo").split("\n").map((l) => l.trim()).filter(Boolean)) { const [cc, ...u] = line.split(/\s+/), url = httpUrl(u.join(" ")); if (!/^[a-z]{2}$/i.test(cc) || !url) throw new UserError(`"${line}" is not valid. Write a country code and a full address, for example: GB https://example.com/uk`); o[cc.toUpperCase()] = url; } await tx`update links set geo_urls = ${json(tx, o)} where id = ${id}`; return "Saved"; });
export const newExperiment = async (f: FormData) => act("editor", async (tx, c) => { await createExperiment(tx, c.workspaceId, c.actor, { siteId: str(f, "site"), name: str(f, "name"), hypothesis: str(f, "hypothesis"), variant: str(f, "variant"), baseline: (num(f, "baseline") ?? 0) / 100, lift: (num(f, "lift") ?? 0) / 100 }); return "Draft created"; });
export const runExperiment = async (id: string) => act("editor", async (tx, c) => { await startExperiment(tx, c.workspaceId, c.actor, id); return "Running. The website was deployed with both versions."; });
export const endExperiment = async (id: string, how: "stopped" | "concluded") => act("editor", async (tx, c) => { await stopExperiment(tx, c.workspaceId, c.actor, id, how); return "Ended. Every visitor sees the original label again."; });
export const uploadConversions = async (f: FormData) => act("editor", async (tx, c) => { const r = await importConversions(tx, c.workspaceId, c.actor, await csvIn(f), { network: str(f, "network"), isTest: f.get("test") === "yes" }); if (!r.created && !r.updated && !r.unchanged) throw new UserError(`No conversion was imported. Line ${r.errors[0]?.line}: ${r.errors[0]?.error}`); return summary(r) + (r.errors[0] ? `. First problem, line ${r.errors[0].line}: ${r.errors[0].error}` : ""); });
export const addPayout = async (f: FormData) => act("editor", async (tx, c) => { await recordPayout(tx, c.workspaceId, c.actor, { network: str(f, "network"), reference: str(f, "reference"), amountCents: moneyIn(f, "amount") ?? 0, currency: (str(f, "currency") || c.currency).toUpperCase(), start: str(f, "start"), end: str(f, "end") }); return "Payout recorded"; });
export const addCost = async (f: FormData) => act("editor", async (tx, c) => { const m = moneyIn(f, "amount"); if (!m || m < 0) throw new UserError("Enter an amount above zero."); const kind = str(f, "kind"); if (!["infrastructure", "traffic", "content", "other"].includes(kind)) throw new UserError("Choose a type of cost."); await tx`insert into cost_ledger (workspace_id, kind, state, amount_micros, site_id, note) values (${c.workspaceId}, ${kind}, 'settled', ${m * 10_000}, ${opt(f, "site")}, ${str(f, "note").slice(0, 200)})`; await audit(tx, c.workspaceId, c.actor, "cost.add", null, { m, kind }); return "Cost recorded"; });
