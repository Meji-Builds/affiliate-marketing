import { tenant } from "@/core/db";
import { UserError } from "@/core/errors";
import { env } from "@/core/env";
import { linkFor } from "@/modules/sites";
import { publicCatalog, rank, understand } from "@/modules/recommend";

/** Answers one question from the catalog. Commission data never reaches this function. */
export async function recommend(q: string, siteId?: string) {
  const query = q.trim().slice(0, 500); if (query.length < 3) throw new UserError("Describe what you are looking for.");
  const catalog = await publicCatalog(siteId), need = understand(query, catalog), matches = rank(query, need, catalog).slice(0, 6), out = [];
  for (const m of matches) {
    const p = m.product as (typeof catalog)[number], link = await tenant(p.workspace_id, (tx) => linkFor(tx, p.workspace_id, { productId: p.id, siteId, placement: siteId ? "embed" : "marketplace" }));
    const { workspace_id: _w, affiliate_url, redirect_allowed, network, ...pub } = p, amazon = /amazon/i.test(network ?? "");
    out.push({ score: m.score, reasons: m.reasons, concerns: m.concerns, monthly_cents: m.monthlyCents, link: redirect_allowed ? `${env.appUrl}/go/${link.code}` : affiliate_url, code: link.code, product: { ...pub, price_cents: amazon ? null : pub.price_cents } });
  }
  return { query, understood: need, catalog_size: catalog.length, matches: out, disclosure: "Links to products are affiliate links. The ranking does not use commission." };
}
export type Recommendation = Awaited<ReturnType<typeof recommend>>;
