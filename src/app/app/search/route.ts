import { tenant } from "@/core/db"; import { session } from "@/server/ctx";
export async function GET(req: Request) {
  const c = await session(); if (!c) return Response.json({ hits: [] }, { status: 401 });
  const q = `%${(new URL(req.url).searchParams.get("q") ?? "").slice(0, 80).replace(/[\\%_]/g, "\\$&")}%`;
  const hits = await tenant(c.workspaceId, (tx) => tx`
    (select '/app/products/' || id as href, name as label, 'Product' as kind from products where name ilike ${q} or category ilike ${q} order by name limit 5) union all
    (select '/app/websites/' || id, name, 'Website' from sites where name ilike ${q} limit 5) union all (select '/app/content/' || id, title, 'Content' from contents where title ilike ${q} order by updated_at desc limit 5) union all
    (select '/app/opportunities/' || id, name, 'Opportunity' from niches where name ilike ${q} limit 5) union all (select '/app/workflows/' || id, name, 'Workflow' from workflows where name ilike ${q} limit 5)`);
  return Response.json({ hits });
}
