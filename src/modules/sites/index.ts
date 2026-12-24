import { zipSync, strToU8 } from "fflate";
import { json, type Tx } from "@/core/db";
import { randomToken, sha256 } from "@/core/crypto";
import { UserError } from "@/core/errors";
import { audit, checkLimit, emit, entitlements } from "@/core/platform";
import { env } from "@/core/env";
import { auditFiles } from "../seo";
import { slugify } from "../util";
import { buildSite, DEFAULT_HOME, type Snapshot } from "./render";

const RESERVED = new Set(["www", "app", "api", "admin", "mail", "static", "assets", "cdn", "status", "help", "support", "docs"]);
export const TEMPLATES = { editorial: "Editorial: serif headings, comparison table first", directory: "Directory: product cards first, wide layout", compact: "Compact: dense, small header, quick reference" } as const;

export async function createSite(tx: Tx, ws: string, actor: string, i: { name: string; tagline?: string; nicheId?: string | null; productIds: string[]; template?: string; publisher?: string; contactEmail?: string | null; accent?: string }) {
  if (!i.name.trim()) throw new UserError("Name the website.");
  if (!i.productIds.length) throw new UserError("Choose at least one product.");
  await checkLimit(tx, ws, "sites");
  let slug = slugify(i.name).slice(0, 44); if (slug.length < 3 || RESERVED.has(slug)) slug = `${slug}-site`;
  const theme = { accent: i.accent ?? "#1f5f4a", home: DEFAULT_HOME };
  let id: string | undefined;
  for (let n = 0; n < 6 && !id; n++) {
    const s = n ? `${slug}-${randomToken(3).toLowerCase().replace(/[^a-z0-9]/g, "x")}` : slug;
    const [r] = await tx`insert into sites (workspace_id, niche_id, name, slug, tagline, template, publisher, contact_email, theme)
      values (${ws}, ${i.nicheId ?? null}, ${i.name.trim()}, ${s}, ${i.tagline ?? ""}, ${i.template ?? "editorial"}, ${i.publisher ?? ""}, ${i.contactEmail ?? null}, ${json(tx, theme)}) on conflict do nothing returning id`;
    id = r?.id;
  }
  if (!id) throw new UserError("That website address is taken. Try another name.");
  await setSiteProducts(tx, ws, id, i.productIds);
  await audit(tx, ws, actor, "site.create", id, { name: i.name });
  await emit(tx, ws, "site.created", { siteId: id });
  return id;
}
export async function setSiteProducts(tx: Tx, ws: string, siteId: string, ids: string[]) {
  await tx`delete from site_products where site_id = ${siteId}`;
  await tx`insert into site_products (workspace_id, site_id, product_id, position) select ${ws}, ${siteId}, p.id, array_position(${ids}::uuid[], p.id) from products p where p.id = any(${ids}::uuid[])`;
}
export async function linkFor(tx: Tx, ws: string, l: { productId: string; siteId?: string | null; contentId?: string | null; campaignId?: string | null; placement?: string; utm?: object }) {
  await tx`insert into links (workspace_id, code, product_id, site_id, content_id, campaign_id, placement, utm)
    values (${ws}, ${randomToken(8).replace(/[-_]/g, "x")}, ${l.productId}, ${l.siteId ?? null}, ${l.contentId ?? null}, ${l.campaignId ?? null}, ${l.placement ?? ""}, ${json(tx, l.utm ?? {})}) on conflict do nothing`;
  const [r] = await tx`select id, code from links where product_id = ${l.productId} and site_id is not distinct from ${l.siteId ?? null} and content_id is not distinct from ${l.contentId ?? null} and campaign_id is not distinct from ${l.campaignId ?? null} and placement = ${l.placement ?? ""}`;
  return r as unknown as { id: string; code: string };
}

/** Collects the current, publishable state of a site. Unapproved content can never enter a snapshot. */
export async function snapshot(tx: Tx, ws: string, siteId: string, o: { preview?: boolean; previewContentId?: string } = {}): Promise<Snapshot> {
  const [s] = await tx`select * from sites where id = ${siteId}`;
  if (!s) throw new UserError("Website not found", 404);
  const rows = await tx`select p.*, g.network, g.redirect_allowed, g.subid_param from site_products sp join products p on p.id = sp.product_id join programs g on g.id = p.program_id where sp.site_id = ${siteId} order by sp.position`;
  const contents = await tx`select * from contents where site_id = ${siteId} and ((stage = 'published' and approved_revision = revision) or id = ${o.previewContentId ?? null}) order by published_at desc nulls first`;
  const extra = [...new Set(contents.flatMap((c) => c.product_ids as string[]))].filter((id) => !rows.some((r) => r.id === id));
  if (extra.length) rows.push(...(await tx`select p.*, g.network, g.redirect_allowed, g.subid_param from products p join programs g on g.id = p.program_id where p.id = any(${extra}::uuid[])`));
  const products = [];
  for (const p of rows) products.push({ ...p, redirect: p.redirect_allowed, verified_at: p.verified_at?.toISOString() ?? null, link_code: o.preview ? "preview" : (await linkFor(tx, ws, { productId: p.id, siteId })).code });
  const [x] = await tx`select id, control, variant from experiments where site_id = ${siteId} and status = 'running'`;
  const media = await tx`select id, hash from media where ${contents.map((c) => c.body_md).join("\n")} like '%media:' || id || '%'`;
  const { e } = await entitlements(tx, ws), [w] = await tx`select branding from workspaces where id = ${ws}`;
  const now = new Date().toISOString();
  return JSON.parse(JSON.stringify({
    site: { id: s.id, name: s.name, slug: s.slug, tagline: s.tagline, template: s.template, language: s.language, publisher: s.publisher, contact_email: s.contact_email, accent: s.theme.accent, home: s.theme.home ?? DEFAULT_HOME, robots_extra: s.robots_extra, hide_badge: e.white_label && !!w.branding.hide_badge, domain: s.domain_verified_at ? s.custom_domain : null, image_ids: Object.fromEntries(media.map((m) => [m.id, m.hash])) },
    products: products.map((p: any) => pick(p, ["id", "slug", "name", "category", "description", "price_cents", "currency", "price_period", "price_per_seat", "free_plan", "max_seats", "features", "strengths", "limitations", "platforms", "rating", "rating_count", "rating_source", "image_url", "verified_at", "available", "network", "redirect", "affiliate_url", "subid_param", "link_code"])),
    contents: contents.map((c) => ({ ...pick(c, ["id", "kind", "title", "slug", "language", "body_md", "meta_title", "meta_description", "product_ids", "sources"]), published_at: c.published_at ?? now, updated_at: c.updated_at })),
    experiment: x ?? null, built_at: now,
  }));
}
const pick = (o: any, k: string[]) => Object.fromEntries(k.map((x) => [x, o[x]]));

/** Builds, audits and stores an immutable release, then switches the live pointer in the same transaction. */
export async function deploy(tx: Tx, ws: string, actor: string, siteId: string, note = "") {
  await tx`select 1 from sites where id = ${siteId} for update`;
  const snap = await snapshot(tx, ws, siteId), files = buildSite(snap), report = auditFiles(files);
  const errors = report.issues.filter((i) => i.severity === "error");
  if (errors.length) throw new UserError(`The release was not deployed. ${errors.length} error${errors.length > 1 ? "s" : ""}, first: ${errors[0].path}: ${errors[0].message}`);
  const [{ n }] = await tx`select coalesce(max(number), 0)::int + 1 as n from releases where site_id = ${siteId}`;
  const [rel] = await tx`insert into releases (workspace_id, site_id, number, note, snapshot, audit, file_count, created_by) values (${ws}, ${siteId}, ${n}, ${note}, ${json(tx, snap)}, ${json(tx, report)}, ${files.size}, ${actor}) returning id`;
  const list = [...files].map(([path, f]) => ({ workspace_id: ws, release_id: rel.id as string, path, content_type: f.type, hash: sha256(f.body), body: f.body }));
  const blobs = [...new Map(list.map((f) => [f.hash, { workspace_id: ws, hash: f.hash, bytes: Buffer.from(f.body) }])).values()].sort((a, b) => a.hash.localeCompare(b.hash));
  await tx`insert into blobs ${tx(blobs)} on conflict do nothing`;
  await tx`insert into release_files ${tx(list, "workspace_id", "release_id", "path", "content_type", "hash")}`;
  await activate(tx, ws, actor, siteId, rel.id, "site.deploy");
  return { id: rel.id as string, number: n as number, files: files.size, audit: report };
}
async function activate(tx: Tx, ws: string, actor: string, siteId: string, releaseId: string, action: string) {
  const r = await tx`update sites set live_release_id = ${releaseId}, status = case when status = 'paused' then 'paused' else 'live' end where id = ${siteId} and exists (select 1 from releases where id = ${releaseId} and site_id = ${siteId}) returning 1`;
  if (!r.length) throw new UserError("That release does not belong to this website.");
  await audit(tx, ws, actor, action, siteId, { releaseId });
  await emit(tx, ws, action === "site.deploy" ? "site.deployed" : "site.rolled_back", { siteId, releaseId });
}
export const rollback = (tx: Tx, ws: string, actor: string, siteId: string, releaseId: string) => activate(tx, ws, actor, siteId, releaseId, "site.rollback");

export function resolvePlaceholders(body: string, v: { base: string; origin: string }) {
  return body.replaceAll("%%BASE%%", v.base).replaceAll("%%ORIGIN%%", v.origin).replaceAll("%%APP%%", env.appUrl);
}
export const siteUrl = (s: { slug: string; custom_domain?: string | null; domain_verified_at?: unknown }) =>
  s.custom_domain && s.domain_verified_at ? `https://${s.custom_domain}` : env.sitesDomain ? `${env.appUrl.startsWith("https") ? "https" : "http"}://${s.slug}.${env.sitesDomain}` : `${env.appUrl}/s/${s.slug}`;

/** A static copy that can be hosted anywhere. Also serves as the site backup: it includes the source snapshot. */
export async function exportZip(tx: Tx, siteId: string, origin?: string) {
  const [s] = await tx`select s.*, r.snapshot from sites s join releases r on r.id = s.live_release_id where s.id = ${siteId}`;
  if (!s) throw new UserError("Deploy the website once before exporting it.");
  const rows = await tx`select f.path, f.content_type, b.bytes from release_files f join blobs b on b.hash = f.hash where f.release_id = ${s.live_release_id}`;
  const out: Record<string, Uint8Array> = { "_backup/snapshot.json": strToU8(JSON.stringify(s.snapshot)) };
  for (const f of rows) out[(f.path.endsWith("/") ? f.path + "index.html" : f.path).slice(1)] = strToU8(resolvePlaceholders(Buffer.from(f.bytes).toString("utf8"), { base: "", origin: origin ?? siteUrl(s as any) }));
  return { name: `${s.slug}.zip`, data: zipSync(out) };
}
/** Restores site settings and content from a backup snapshot into drafts of the same site. */
export async function restoreContent(tx: Tx, ws: string, actor: string, siteId: string, releaseId: string) {
  const [r] = await tx`select snapshot, number from releases where id = ${releaseId} and site_id = ${siteId}`;
  if (!r) throw new UserError("Release not found", 404);
  const s = r.snapshot as Snapshot;
  await tx`update sites set name = ${s.site.name}, tagline = ${s.site.tagline}, template = ${s.site.template}, publisher = ${s.site.publisher}, theme = theme || ${json(tx, { accent: s.site.accent, home: s.site.home })} where id = ${siteId}`;
  for (const c of s.contents) {
    const [cur] = await tx`select revision, body_md from contents where id = ${c.id} for update`;
    if (!cur || cur.body_md === c.body_md) continue;
    // Restored text was approved in its day, but it must pass the current checks again before it goes live.
    await tx`update contents set title = ${c.title}, body_md = ${c.body_md}, meta_title = ${c.meta_title}, meta_description = ${c.meta_description}, revision = revision + 1, stage = 'fact_check', checks = '{}', updated_at = now() where id = ${c.id}`;
    await tx`insert into content_versions (workspace_id, content_id, revision, title, body_md, meta_title, meta_description, author, note) values (${ws}, ${c.id}, ${cur.revision + 1}, ${c.title}, ${c.body_md}, ${c.meta_title}, ${c.meta_description}, ${actor}, ${`Restored from release ${r.number}`})`;
  }
  await audit(tx, ws, actor, "site.restore", siteId, { releaseId });
}
