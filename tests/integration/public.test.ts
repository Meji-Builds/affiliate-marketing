import { expect, it } from "vitest"; import { system } from "@/core/db"; import { POST } from "@/app/api/public/t/route"; import { deploy, snapshot } from "@/modules/sites"; import { inkOn } from "@/modules/sites/render"; import { t, useDatabase, workspaceWithSite } from "../helpers";
useDatabase();
it("stops counting visits from one address after 240 a minute", async () => {
  const { siteId } = await workspaceWithSite(); await Promise.all(Array.from({ length: 260 }, () => POST(new Request("http://localhost/api/public/t", { method: "POST", headers: { "user-agent": "Mozilla/5.0 (Windows NT 10.0) Chrome/130", "x-forwarded-for": "203.0.113.9" }, body: JSON.stringify({ site: siteId, kind: "view", path: "/" }) }) as never)));
  const [{ n }] = await system()`select coalesce(sum(count), 0)::int as n from rate_limits where key like 't:%'`; expect(n).toBeGreaterThan(240); const [{ v }] = await system()`select count(*)::int as v from pageviews where site_id = ${siteId}`; expect(v).toBeLessThanOrEqual(240);
});
it("previews a draft without writing, so it cannot block a deployment", async () => {
  const { ws, siteId } = await workspaceWithSite(); await t(ws, async (tx) => { await tx`set transaction read only`; await snapshot(tx, ws, siteId, { preview: true }); }); expect(await t(ws, (tx) => tx`select 1 from links`)).toHaveLength(0);
});
it("puts the accent in the stylesheet with readable button text, and never in an inline style", async () => {
  const { ws, siteId } = await workspaceWithSite(); await t(ws, async (tx) => { await tx`update sites set theme = theme || '{"accent":"#ffe066"}' where id = ${siteId}`; await deploy(tx, ws, "user:x", siteId); });
  const fs = await t(ws, (tx) => tx`select f.path, b.bytes from release_files f join blobs b on b.workspace_id = f.workspace_id and b.hash = f.hash`), css = fs.find((f) => f.path === "/style.css")!.bytes.toString(); expect(css).toContain("--accent:#ffe066;--accent-ink:#000"); for (const f of fs) expect(f.bytes.toString()).not.toMatch(/\sstyle="/); expect(inkOn("#1f5f4a")).toBe("#fff");
});
