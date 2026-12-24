import { UserError } from "@/core/errors";
/** RFC 4180 parser: quoted fields, doubled quotes, CRLF. Returns objects keyed by normalised header. */
export function parseCsv(text: string, maxRows = 20_000): Record<string, string>[] {
  const rows: string[][] = []; let row: string[] = [], f = "", q = false;
  const src = text.replace(/^\uFEFF/, "");
  for (let i = 0; i < src.length; i++) {
    const c = src[i];
    if (q) { if (c === '"') { if (src[i + 1] === '"') { f += '"'; i++; } else q = false; } else f += c; }
    else if (c === '"' && f === "") q = true;
    else if (c === ",") { row.push(f); f = ""; }
    else if (c === "\n" || c === "\r") { if (c === "\r" && src[i + 1] === "\n") i++; row.push(f); f = ""; if (row.some((x) => x.trim())) rows.push(row); row = []; }
    else f += c;
  }
  if (q) throw new UserError("The CSV has an unclosed quote.");
  row.push(f); if (row.some((x) => x.trim())) rows.push(row);
  if (rows.length < 2) throw new UserError("The CSV needs a header row and at least one data row.");
  if (rows.length - 1 > maxRows) throw new UserError(`Import at most ${maxRows} rows at a time.`);
  const head = rows[0].map((h) => h.trim().toLowerCase().replace(/[^a-z0-9]+/g, "_").replace(/^_|_$/g, ""));
  return rows.slice(1).map((r) => Object.fromEntries(head.map((h, i) => [h, (r[i] ?? "").trim()])));
}
/** Parses "1,234.50" or "$12" into cents; null for blank. */
export function cents(v: string | undefined): number | null {
  if (!v?.trim()) return null;
  const n = Number(v.replace(/[$€£₦\s]/g, "").replace(/,(?=\d{3}(\D|$))/g, ""));
  if (!Number.isFinite(n)) throw new UserError(`"${v}" is not an amount`);
  return Math.round(n * 100);
}
export const bool = (v?: string) => /^(1|true|yes|y)$/i.test(v ?? "");
export const list = (v?: string) => (v ?? "").split(/[|;]/).map((s) => s.trim()).filter(Boolean);
/** Quotes for export, and defuses values that a spreadsheet would run as a formula. */
export const csvCell = (v: unknown) => {
  let s = v == null ? "" : v instanceof Date ? v.toISOString() : typeof v === "object" ? JSON.stringify(v) : String(v);
  if (typeof v === "string" && /^[=+\-@\t]/.test(s)) s = "'" + s;
  return /[",\n\r]/.test(s) ? `"${s.replace(/"/g, '""')}"` : s;
};
