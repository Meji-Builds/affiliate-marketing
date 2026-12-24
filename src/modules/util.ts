export const slugify = (s: string) => s.normalize("NFKD").replace(/[\u0300-\u036f]/g, "").toLowerCase().replace(/&/g, " and ").replace(/[^a-z0-9]+/g, "-").replace(/^-+|-+$/g, "").slice(0, 70).replace(/-+$/, "") || "item";
export function money(cents: number | null | undefined, currency = "USD") {
  if (cents == null) return "n/a";
  return new Intl.NumberFormat("en-US", { style: "currency", currency, minimumFractionDigits: cents % 100 ? 2 : 0 }).format(cents / 100);
}
export const pct = (v: number | null | undefined, d = 1) => (v == null || !Number.isFinite(v) ? "n/a" : `${(v * 100).toFixed(d)}%`);
export const clamp = (v: number, a = 0, b = 1) => Math.min(b, Math.max(a, v));
export const httpUrl = (v: string) => { try { const u = new URL(v); return (u.protocol === "https:" || u.protocol === "http:") && !u.username ? u.href : null; } catch { return null; } };
export const isUuid = (v: unknown): v is string => typeof v === "string" && /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i.test(v);
export const day = (d: Date | string) => new Date(d).toISOString().slice(0, 10);
