import type { Tx } from "@/core/db";

/**
 * Revenue queries. Test conversions are always excluded here and shown only where labelled.
 * Currencies are never added together: `currency` selects one, and others are reported separately.
 */
export type Range = { from: string; to: string };
export const lastDays = (n: number): Range => ({ from: new Date(Date.now() - (n - 1) * 864e5).toISOString().slice(0, 10), to: new Date().toISOString().slice(0, 10) });

export async function overview(tx: Tx, currency: string, r: Range) {
  const [t] = await tx`select
    (select count(*) from pageviews where not is_bot and created_at >= ${r.from}::date and created_at < ${r.to}::date + 1)::int as views,
    (select count(distinct visitor) from pageviews where not is_bot and created_at >= ${r.from}::date and created_at < ${r.to}::date + 1)::int as visitors,
    (select count(*) from clicks where not is_bot and created_at >= ${r.from}::date and created_at < ${r.to}::date + 1)::int as clicks,
    (select count(*) from clicks where is_bot and created_at >= ${r.from}::date and created_at < ${r.to}::date + 1)::int as bot_clicks,
    (select count(*) from conversions where not is_test and status <> 'reversed' and occurred_at >= ${r.from}::date and occurred_at < ${r.to}::date + 1)::int as conversions,
    (select count(*) from conversions where is_test)::int as test_conversions,
    (select coalesce(sum(commission_cents) filter (where status = 'pending'), 0) from conversions where not is_test and currency = ${currency} and occurred_at >= ${r.from}::date and occurred_at < ${r.to}::date + 1)::bigint as pending_cents,
    (select coalesce(sum(commission_cents) filter (where status in ('approved','paid')), 0) from conversions where not is_test and currency = ${currency} and occurred_at >= ${r.from}::date and occurred_at < ${r.to}::date + 1)::bigint as earned_cents,
    (select coalesce(sum(commission_cents) filter (where status = 'reversed'), 0) from conversions where not is_test and currency = ${currency} and occurred_at >= ${r.from}::date and occurred_at < ${r.to}::date + 1)::bigint as reversed_cents,
    (select coalesce(sum(amount_micros), 0) from cost_ledger where state <> 'released' and created_at >= ${r.from}::date and created_at < ${r.to}::date + 1)::bigint as cost_micros`;
  const other = await tx`select currency, sum(commission_cents)::bigint as cents from conversions where not is_test and status in ('approved','paid') and currency <> ${currency} and occurred_at >= ${r.from}::date and occurred_at < ${r.to}::date + 1 group by currency`;
  return { ...(t as any), other } as { views: number; visitors: number; clicks: number; bot_clicks: number; conversions: number; test_conversions: number; pending_cents: number; earned_cents: number; reversed_cents: number; cost_micros: number; other: { currency: string; cents: number }[] };
}
export const daily = (tx: Tx, currency: string, r: Range) => tx`
  select d::date::text as day,
    (select count(*) from pageviews where not is_bot and created_at >= d and created_at < d + interval '1 day')::int as views,
    (select count(*) from clicks where not is_bot and created_at >= d and created_at < d + interval '1 day')::int as clicks,
    (select coalesce(sum(commission_cents), 0) from conversions where not is_test and status in ('approved','paid') and currency = ${currency} and occurred_at >= d and occurred_at < d + interval '1 day')::bigint as earned
  from generate_series(${r.from}::date, ${r.to}::date, interval '1 day') d order by d`;

const DIMS = {
  site: { t: "sites", col: "site_id", label: "name", views: true }, content: { t: "contents", col: "content_id", label: "title", views: true },
  product: { t: "products", col: "product_id", label: "name", views: false }, campaign: { t: "campaigns", col: "campaign_id", label: "name", views: false },
} as const;
export type Dim = keyof typeof DIMS | "network" | "country";
export type PerfRow = { id: string; label: string; views: number | null; clicks: number; conversions: number; earned: number; pending: number; reversed: number; cost_micros: number };
export async function performance(tx: Tx, dim: Dim, currency: string, r: Range): Promise<PerfRow[]> {
  if (dim === "network" || dim === "country") {
    // A conversion belongs to the country of the click it matched. Reports do not state one themselves.
    const cv = dim === "network" ? tx`x.network` : tx`coalesce(k.country, 'Unknown')`, ck = dim === "network" ? tx`g.network` : tx`coalesce(k.country, 'Unknown')`;
    return (await tx`
      with c as (select ${ck} as id, count(*)::int as clicks from clicks k left join products p on p.id = k.product_id left join programs g on g.id = p.program_id where not k.is_bot and k.created_at >= ${r.from}::date and k.created_at < ${r.to}::date + 1 group by 1),
      v as (select ${cv} as id, count(*) filter (where x.status <> 'reversed')::int as conversions, coalesce(sum(commission_cents) filter (where x.status in ('approved','paid')), 0)::bigint as earned, coalesce(sum(commission_cents) filter (where x.status = 'pending'), 0)::bigint as pending, coalesce(sum(commission_cents) filter (where x.status = 'reversed'), 0)::bigint as reversed
        from conversions x left join clicks k on k.id = x.click_id where not x.is_test and x.currency = ${currency} and x.occurred_at >= ${r.from}::date and x.occurred_at < ${r.to}::date + 1 group by 1)
      select id, id as label, null::int as views, coalesce(clicks, 0) as clicks, coalesce(conversions, 0) as conversions, coalesce(earned, 0)::bigint as earned, coalesce(pending, 0)::bigint as pending, coalesce(reversed, 0)::bigint as reversed, 0::bigint as cost_micros from c full join v using (id) order by earned desc, clicks desc limit 200`) as unknown as PerfRow[];
  }
  const d = DIMS[dim], col = tx(d.col), hasCost = dim !== "product";
  return (await tx`
    select e.id, e.${tx(d.label)} as label,
      ${d.views ? tx`(select count(*) from pageviews v where v.${col} = e.id and not v.is_bot and v.created_at >= ${r.from}::date and v.created_at < ${r.to}::date + 1)::int` : tx`null::int`} as views,
      (select count(*) from clicks k where k.${col} = e.id and not k.is_bot and k.created_at >= ${r.from}::date and k.created_at < ${r.to}::date + 1)::int as clicks,
      c.conversions, c.earned, c.pending, c.reversed,
      ${hasCost ? tx`(select coalesce(sum(amount_micros), 0) from cost_ledger l where l.${col} = e.id and l.state <> 'released' and l.created_at >= ${r.from}::date and l.created_at < ${r.to}::date + 1)::bigint` : tx`0::bigint`} as cost_micros
    from ${tx(d.t)} e cross join lateral (
      select count(*) filter (where status <> 'reversed')::int as conversions, coalesce(sum(commission_cents) filter (where status in ('approved','paid')), 0)::bigint as earned,
        coalesce(sum(commission_cents) filter (where status = 'pending'), 0)::bigint as pending, coalesce(sum(commission_cents) filter (where status = 'reversed'), 0)::bigint as reversed
      from conversions x where x.${col} = e.id and not x.is_test and x.currency = ${currency} and x.occurred_at >= ${r.from}::date and x.occurred_at < ${r.to}::date + 1) c
    order by c.earned desc, clicks desc, label limit 200`) as unknown as PerfRow[];
}

/** Two-sided 95% Wilson interval for a rate. */
export function wilson(k: number, n: number, z = 1.96): [number, number] {
  if (!n) return [0, 1];
  const p = k / n, d = 1 + (z * z) / n, c = p + (z * z) / (2 * n), h = z * Math.sqrt((p * (1 - p)) / n + (z * z) / (4 * n * n));
  return [Math.max(0, (c - h) / d), Math.min(1, (c + h) / d)];
}
/** Linear trend with a 95% prediction band. Refuses to forecast from fewer than 21 days or near-empty data. */
export function forecast(series: number[], days: number): { ok: true; total: number; low: number; high: number } | { ok: false; reason: string } {
  const n = series.length, active = series.filter((x) => x > 0).length;
  if (n < 21 || active < 14) return { ok: false, reason: `Needs 21 days with activity on at least 14; there ${active === 1 ? "is" : "are"} ${active} active day${active === 1 ? "" : "s"}` };
  const mx = (n - 1) / 2, my = series.reduce((a, b) => a + b, 0) / n, sxx = series.reduce((a, _, i) => a + (i - mx) ** 2, 0);
  const slope = series.reduce((a, y, i) => a + (i - mx) * (y - my), 0) / sxx, at = (i: number) => my + slope * (i - mx);
  const s = Math.sqrt(series.reduce((a, y, i) => a + (y - at(i)) ** 2, 0) / (n - 2));
  const m = n - 1 + (days + 1) / 2, total = Math.max(0, days * at(m)), half = 2 * s * Math.sqrt(days + (days * days) * (1 / n + (m - mx) ** 2 / sxx));
  return { ok: true, total: Math.round(total), low: Math.max(0, Math.round(total - half)), high: Math.round(total + half) };
}
