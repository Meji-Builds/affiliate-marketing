import { z } from "zod";
import { json, type Tx } from "@/core/db";
import { UserError, messageOf } from "@/core/errors";
import { audit, emit, notify } from "@/core/platform";
import { bool, cents, list, parseCsv } from "./csv";
import { httpUrl, money, slugify } from "./util";

const url = z.string().trim().refine((v) => !!httpUrl(v), "Enter a full http(s) URL");
const optUrl = z.string().trim().transform((v) => v || null).nullable().refine((v) => !v || !!httpUrl(v), "Enter a full http(s) URL");
export const programInput = z.object({
  network: z.string().trim().min(1, "Choose a network"), name: z.string().trim().min(1, "Name the program").max(120),
  external_id: z.string().nullable().default(null),
  commission_type: z.enum(["percent", "flat"]).default("percent"),
  commission_value: z.number().min(0).nullable().default(null),
  recurring: z.boolean().default(false), recurring_months: z.number().int().positive().nullable().default(null),
  cookie_days: z.number().int().min(0).nullable().default(null),
  epc_cents: z.number().int().min(0).nullable().default(null),
  reversal_rate: z.number().min(0).max(1).nullable().default(null),
  countries: z.array(z.string()).default([]),
  redirect_allowed: z.boolean().default(false), email_allowed: z.boolean().default(false), social_allowed: z.boolean().default(true),
  subid_param: z.string().regex(/^[\w.\-]{1,40}$/, "Tracking parameter may use letters, digits, dot, dash and underscore").nullable().default(null),
  restrictions: z.string().max(2000).nullable().default(null),
  source: z.string().default("manual"), source_url: optUrl.default(null), verified: z.boolean().default(false),
});
export const productInput = z.object({
  name: z.string().trim().min(1, "Name the product").max(120), affiliate_url: url, homepage_url: optUrl.default(null),
  category: z.string().trim().min(1, "Give the product a category").max(60), description: z.string().max(2000).default(""),
  price_cents: z.number().int().min(0).nullable().default(null), currency: z.string().regex(/^[A-Z]{3}$/, "Use a 3-letter currency code").default("USD"),
  price_period: z.enum(["once", "month", "year"]).default("month"), price_per_seat: z.boolean().default(false), free_plan: z.boolean().default(false),
  max_seats: z.number().int().positive().nullable().default(null),
  features: z.array(z.string()).default([]), strengths: z.array(z.string()).default([]), limitations: z.array(z.string()).default([]), platforms: z.array(z.string()).default([]),
  rating: z.number().min(0).max(5).nullable().default(null), rating_count: z.number().int().min(0).nullable().default(null), rating_source: z.string().nullable().default(null),
  image_url: optUrl.default(null), source: z.string().default("manual"), source_url: optUrl.default(null), verified: z.boolean().default(false), available: z.boolean().default(true),
}).refine((p) => p.rating == null || !!p.rating_source, "A rating needs the name of its source");

export type Program = z.infer<typeof programInput>; export type ProductIn = z.infer<typeof productInput>;
const firstIssue = (e: z.ZodError) => e.issues[0]?.message ?? "Invalid value";
export function parse<T>(s: z.ZodType<T>, v: unknown): T { const r = s.safeParse(v); if (!r.success) throw new UserError(firstIssue(r.error)); return r.data; }

/** Records a change to a tracked field, and raises an alert when money or availability moved. */
async function track(tx: Tx, ws: string, entity: "product" | "program", id: string, name: string, before: any, after: any, fields: string[]) {
  for (const f of fields) {
    const a = before[f], b = after[f];
    if (String(a ?? "") === String(b ?? "")) continue;
    await tx`insert into catalog_changes (workspace_id, entity, entity_id, entity_name, field, old_value, new_value) values (${ws}, ${entity}, ${id}, ${name}, ${f}, ${a == null ? null : String(a)}, ${b == null ? null : String(b)})`;
    await emit(tx, ws, "catalog.changed", { entity, id, field: f });
    if (["commission_value", "available", "price_cents"].includes(f)) {
      const show = (v: unknown) => (f === "price_cents" ? money(v as number, after.currency) : f === "available" ? (v ? "available" : "unavailable") : String(v ?? "unknown"));
      await notify(tx, ws, { level: f === "available" && !b ? "critical" : "warning", title: `${name}: ${f === "price_cents" ? "price" : f === "available" ? "availability" : "commission"} changed`, body: `${show(a)} → ${show(b)}`, href: entity === "product" ? `/app/products/${id}` : "/app/products" });
    }
  }
}

export async function saveProgram(tx: Tx, ws: string, actor: string, input: unknown) {
  const { verified, ...p } = parse(programInput, input);
  const row = { ...p, workspace_id: ws, verified_at: verified ? new Date() : null };
  const [old] = await tx`select * from programs where network = ${p.network} and name = ${p.name} for update`;
  const cols = Object.keys(row) as (keyof typeof row)[];
  const [r] = old
    ? await tx`update programs set ${tx({ ...row, epc_cents: p.epc_cents ?? old.epc_cents } as any, ...(cols as any))} where id = ${old.id} returning *`
    : await tx`insert into programs ${tx(row as any)} returning *`;
  if (old) await track(tx, ws, "program", r.id, r.name, old, r, ["commission_value", "commission_type", "cookie_days", "recurring", "redirect_allowed"]);
  else await audit(tx, ws, actor, "program.create", r.id, { name: p.name });
  return { id: r.id as string, created: !old };
}
export async function saveProduct(tx: Tx, ws: string, actor: string, programId: string, input: unknown, id?: string) {
  const { verified, ...p } = parse(productInput, input);
  const slug = slugify(p.name);
  const [old] = id ? await tx`select * from products where id = ${id} for update` : await tx`select * from products where slug = ${slug} for update`;
  if (id && !old) throw new UserError("Product not found", 404);
  const row: any = { ...p, workspace_id: ws, program_id: programId, verified_at: verified ? new Date() : null, updated_at: new Date() };
  const [r] = old
    ? await tx`update products set ${tx(row)} where id = ${old.id} returning *`
    : await tx`insert into products ${tx({ ...row, slug })} returning *`;
  if (old) await track(tx, ws, "product", r.id, r.name, old, r, ["price_cents", "available", "affiliate_url", "free_plan"]);
  else await audit(tx, ws, actor, "product.create", r.id, { name: p.name });
  return { id: r.id as string, created: !old };
}

const num = (v?: string) => { if (!v?.trim()) return null; const n = Number(v.replace(/[%,]/g, "")); if (!Number.isFinite(n)) throw new UserError(`"${v}" is not a number`); return n; };

/** Imports programs and products. A bad row is reported with its line number and never blocks good rows. */
export async function importCatalog(tx: Tx, ws: string, actor: string, csv: string, o: { source: string; verified: boolean; isTest?: boolean }) {
  const rows = parseCsv(csv, 5000), errors: { line: number; error: string }[] = [];
  let ok = 0, updated = 0;
  // The first row of a program defines its terms, so sparse later rows do not overwrite them.
  const programs = new Map<string, string>();
  for (const [i, r] of rows.entries()) {
    try {
      await tx.savepoint(async (sp) => {
        const t = sp as Tx;
        const network = r.network || o.source, programName = r.program || r.program_name || r.merchant || r.advertiser || r.name;
        const common = { source: o.source, source_url: r.source_url || null, verified: o.verified };
        const flat = /flat|fixed/i.test(r.commission_type ?? "");
        const pkey = `${network}|${programName}`;
        const program = programs.has(pkey) ? { id: programs.get(pkey)! } : await saveProgram(t, ws, actor, {
          ...common, network, name: programName, external_id: r.program_id || null, commission_type: flat ? "flat" : "percent", commission_value: num(r.commission || r.commission_value),
          recurring: bool(r.recurring), recurring_months: num(r.recurring_months), cookie_days: num(r.cookie_days), epc_cents: cents(r.epc), reversal_rate: r.reversal_rate ? num(r.reversal_rate)! / (r.reversal_rate.includes("%") ? 100 : 1) : null,
          countries: list(r.countries).map((c) => c.toUpperCase()), redirect_allowed: bool(r.redirect_allowed), email_allowed: bool(r.email_allowed), social_allowed: r.social_allowed ? bool(r.social_allowed) : true, subid_param: r.subid_param || null, restrictions: r.restrictions || null,
        });
        const p = await saveProduct(t, ws, actor, program.id, {
          ...common, name: r.name || r.product, affiliate_url: r.affiliate_url || r.url || r.link || "", homepage_url: r.homepage_url || null, category: r.category || "", description: r.description || "",
          price_cents: cents(r.price), currency: (r.currency || "USD").toUpperCase(), price_period: (r.price_period || "month").toLowerCase(), price_per_seat: bool(r.price_per_seat), free_plan: bool(r.free_plan), max_seats: num(r.max_seats),
          features: list(r.features), strengths: list(r.strengths), limitations: list(r.limitations), platforms: list(r.platforms), rating: num(r.rating), rating_count: num(r.rating_count), rating_source: r.rating_source || null, image_url: r.image_url || null,
          available: r.available ? bool(r.available) : true,
        });
        programs.set(pkey, program.id);
        p.created ? ok++ : updated++;
      });
    } catch (e) { if (errors.length < 200) errors.push({ line: i + 2, error: messageOf(e) }); }
  }
  const [b] = await tx`insert into import_batches (workspace_id, kind, source, is_test, rows_ok, rows_updated, rows_failed, errors, created_by)
    values (${ws}, 'catalog', ${o.source}, ${o.isTest ?? false}, ${ok}, ${updated}, ${rows.length - ok - updated}, ${json(tx, errors)}, ${actor}) returning id`;
  await audit(tx, ws, actor, "catalog.import", b.id, { ok, updated, failed: rows.length - ok - updated });
  return { created: ok, updated, failed: rows.length - ok - updated, errors };
}

/** Imports keyword metrics exported from a keyword tool. */
export async function importKeywords(tx: Tx, ws: string, actor: string, nicheId: string, csv: string, source: string, verified: boolean) {
  const rows = parseCsv(csv, 10_000); let n = 0; const errors: { line: number; error: string }[] = [];
  const { classifyIntent, clusterKeywords } = await import("./seo");
  for (const [i, r] of rows.entries()) {
    try {
      const phrase = (r.keyword || r.phrase || r.query || "").toLowerCase().trim();
      if (!phrase) throw new UserError("Missing keyword");
      const volume = num(r.volume || r.search_volume || r.avg_monthly_searches), difficulty = num(r.difficulty || r.kd || r.keyword_difficulty);
      if (difficulty != null && (difficulty < 0 || difficulty > 100)) throw new UserError("Difficulty must be 0 to 100");
      await tx`insert into keywords (workspace_id, niche_id, phrase, volume, difficulty, cpc_cents, intent, source, verified)
        values (${ws}, ${nicheId}, ${phrase}, ${volume == null ? null : Math.round(volume)}, ${difficulty == null ? null : Math.round(difficulty)}, ${cents(r.cpc)}, ${classifyIntent(phrase)}, ${source}, ${verified})
        on conflict (workspace_id, niche_id, phrase) do update set volume = excluded.volume, difficulty = excluded.difficulty, cpc_cents = excluded.cpc_cents, source = excluded.source, verified = excluded.verified`;
      n++;
    } catch (e) { errors.push({ line: i + 2, error: messageOf(e) }); if ((e as any).code) throw e; }
  }
  const all = await tx`select id, phrase from keywords where niche_id = ${nicheId}`;
  for (const c of clusterKeywords(all.map((k) => ({ id: k.id as string, phrase: k.phrase as string })))) await tx`update keywords set cluster = ${c.label} where id = any(${c.ids}::uuid[])`;
  await tx`insert into import_batches (workspace_id, kind, source, rows_ok, rows_failed, errors, created_by) values (${ws}, 'keywords', ${source}, ${n}, ${errors.length}, ${json(tx, errors)}, ${actor})`;
  return { imported: n, failed: errors.length, errors };
}
