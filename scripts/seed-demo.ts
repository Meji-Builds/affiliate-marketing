import { closeDb, system, tenant } from "@/core/db"; import { createSession, register, resolveSession } from "@/modules/auth"; import { importCatalog, importKeywords } from "@/modules/catalog"; import { createNiche } from "@/modules/opportunities"; import { createSite, deploy } from "@/modules/sites"; import { advance, approveContent, createContent, publish } from "@/modules/content"; import { importConversions } from "@/modules/tracking";
import { CATALOG, KEYWORDS } from "../tests/fixtures";
/** Fills an empty install with fictional products so every screen has something to show. Conversions are stored as test data and never count as revenue. */
if (process.env.NODE_ENV === "production") { console.error("The demo data is fictional and must not go into a production install."); process.exit(1); }
const email = "demo@example.test", password = process.env.DEMO_PASSWORD ?? "demo password 123";
if ((await system()`select 1 from users where email = ${email}`).length) { console.log("The demo account already exists."); await closeDb(); process.exit(0); }
const c = (await resolveSession((await createSession(await register({ email, password, name: "Demo Owner", workspace: "Demo workspace (fictional data)", ip: "seed" }))).token))!, ws = c.workspaceId;
await system()`update workspaces set kind = 'owner' where id = ${ws}`;
const { siteId } = await tenant(ws, async (tx) => {
  await importCatalog(tx, ws, c.actor, CATALOG, { source: "Fictional demo catalog", verified: true }); const nicheId = await createNiche(tx, ws, c.actor, { name: "Project tools (demo)", category: "Project management" }); await importKeywords(tx, ws, c.actor, nicheId, KEYWORDS, "Fictional demo keywords", false);
  const ps = await tx`select id from products order by name`; return { siteId: await createSite(tx, ws, c.actor, { name: "Demo Tools", tagline: "A demo site with fictional products.", nicheId, productIds: ps.map((p) => p.id), publisher: "Demo Media", contactEmail: "demo@example.test" }) };
});
const id = await tenant(ws, (tx) => createContent(tx, ws, c.actor, { siteId, kind: "comparison", keyword: "taskly vs planforge", start: false })); while ((await advance(ws, id)).next);
await tenant(ws, async (tx) => { await approveContent(tx, ws, c.actor, id); await publish(tx, ws, id); await deploy(tx, ws, c.actor, siteId, "Demo release"); });
await tenant(ws, (tx) => importConversions(tx, ws, c.actor, `transaction_id,status,sale,commission,currency,date\nDEMO-1,approved,80,16,USD,${new Date().toISOString().slice(0, 10)}`, { network: "Demo network", isTest: true }));
console.log(`Demo ready. Sign in as ${email} with the password "${password}".`); await closeDb();
