import { expect, it, describe } from "vitest";
import { system } from "@/core/db";
import { acceptInvite, changePassword, createSession, deleteAccount, invite, login, register, removeMember, requestReset, resetPassword, resolveSession, switchWorkspace } from "@/modules/auth";
import { saveIntegration } from "@/modules/connectors";
import { account, t, useDatabase, workspaceWithSite } from "../helpers";
useDatabase();

describe("tenant isolation", () => {
  it("hides every tenant table from other workspaces, and from queries with no workspace", async () => {
    const a = await workspaceWithSite(), b = await account();
    const tables = (await system()`select tablename from pg_policies where policyname = 'tenant'`).map((r) => r.tablename as string); expect(tables.length).toBeGreaterThan(45);
    for (const name of tables) { const col = name === "workspaces" ? "id" : "workspace_id"; const [r] = await t(b.workspaceId, (tx) => tx`select count(*)::int as n from ${tx(name)} where ${tx(col)} <> ${b.workspaceId}`); expect(r.n, name).toBe(0); }
    expect((await t(a.ws, (tx) => tx`select count(*)::int as n from products`))[0].n).toBe(3);
    expect((await t("00000000-0000-0000-0000-000000000000", (tx) => tx`select count(*)::int as n from products`))[0].n).toBe(0);
  });
  it("every table with a workspace_id is protected", async () => { const open = await system()`select c.relname from pg_class c join pg_attribute a on a.attrelid = c.oid and a.attname = 'workspace_id' where c.relkind = 'r' and c.relnamespace = 'public'::regnamespace and not c.relrowsecurity`; expect(open.map((r) => r.relname).sort()).toEqual(["invites", "memberships", "sessions"]); for (const n of ["users", "sessions", "memberships", "invites", "auth_tokens", "webhook_events"]) await expect(t("00000000-0000-0000-0000-000000000000", (tx) => tx`select 1 from ${tx(n)}`), n).rejects.toThrow(/permission denied/); });
  it("blocks cross-tenant writes and references", async () => {
    const a = await workspaceWithSite(), b = await workspaceWithSite();
    await expect(t(b.ws, (tx) => tx`insert into notifications (workspace_id, title) values (${a.ws}, 'x')`)).rejects.toThrow(/row-level security/);
    expect((await t(b.ws, (tx) => tx`update products set name = 'stolen' where id = ${a.products[0].id} returning 1`)).length).toBe(0); expect((await t(b.ws, (tx) => tx`delete from sites where id = ${a.siteId} returning 1`)).length).toBe(0);
    await expect(t(b.ws, (tx) => tx`insert into site_products (workspace_id, site_id, product_id) values (${b.ws}, ${b.siteId}, ${a.products[0].id})`)).rejects.toThrow(/foreign key/);
  });
  it("a tenant cannot change its own plan, invoices, audit log or privileged workspace fields", async () => {
    const { workspaceId: ws } = await account(); for (const q of [`update subscriptions set plan_id = 'scale'`, `delete from audit_log`, `update workspaces set kind = 'owner'`, `update workspaces set is_marketplace = true`, `insert into invoices (workspace_id, provider, external_id, amount_cents, currency, status) values ('${ws}', 'x', 'x', 1, 'USD', 'paid')`]) await expect(t(ws, (tx) => tx.unsafe(q)), q).rejects.toThrow(/permission denied/); });
  it("encrypts credentials at rest", async () => { const { workspaceId: ws, actor } = await account(); await t(ws, (tx) => saveIntegration(tx, ws, actor, "awin", "", { publisher: "1", token: "super-secret-token" })); const [r] = await system()`select row_to_json(i)::text as j from integrations i where workspace_id = ${ws}`; expect(r.j).not.toContain("super-secret-token"); });
});
describe("authentication", () => {
  const who = (e: string) => ({ email: e, name: "A", password: "correct horse battery", workspace: "W", ip: e });
  it("signs in, rejects wrong passwords, and rejects duplicates and weak passwords", async () => { await register(who("a@x.test")); expect((await login({ email: "A@x.test", password: "correct horse battery", ip: "1" })).token).toBeTruthy(); await expect(login({ email: "a@x.test", password: "wrong", ip: "1" })).rejects.toThrow("incorrect"); await expect(login({ email: "nobody@x.test", password: "wrong", ip: "1" })).rejects.toThrow("incorrect"); await expect(register(who("a@x.test"))).rejects.toThrow("already exists"); await expect(register({ ...who("b@x.test"), password: "short" })).rejects.toThrow("10 characters"); });
  it("limits password guessing per account", async () => { await register(who("rl@x.test")); let msg = ""; for (let i = 0; i < 12; i++) await login({ email: "rl@x.test", password: "no", ip: `ip${i}` }).catch((e) => (msg = e.message)); expect(msg).toContain("Too many attempts"); });
  it("stores only a hash of the session token, and ignores expired sessions", async () => { const id = await register(who("s@x.test")), s = await createSession(id); expect((await system()`select 1 from sessions where token_hash = ${s.token}`).length).toBe(0); expect(await resolveSession(s.token)).toBeTruthy(); await system()`update sessions set expires_at = now() - interval '1 second' where user_id = ${id}`; expect(await resolveSession(s.token)).toBeNull(); });
  it("resets a password once, and ends every session", async () => { const id = await register(who("r@x.test")), s = await createSession(id); await requestReset("r@x.test", "r"); const [m] = await system()`select body from outbox_messages where recipient = 'r@x.test' and subject like 'Reset%'`, token = m.body.match(/token=([\w-]+)/)[1]; await resetPassword(token, "another long password"); expect(await resolveSession(s.token)).toBeNull(); await expect(resetPassword(token, "another long password")).rejects.toThrow("already used"); await login({ email: "r@x.test", password: "another long password", ip: "r" }); });
  it("changing a password ends other sessions only", async () => { const id = await register(who("c@x.test")), a = await createSession(id), b = await createSession(id); await changePassword(id, "correct horse battery", "a brand new password", a.token); expect(await resolveSession(a.token)).toBeTruthy(); expect(await resolveSession(b.token)).toBeNull(); });
});
describe("membership", () => {
  it("invites are bound to the invited address, limited by plan, and used once", async () => {
    const free = await account(); await expect(invite(free, "x@x.test", "editor")).rejects.toThrow("Upgrade");
    const o = await account({ plan: "growth" }), g = await account(), other = await account(), token = new URL(await invite(o, g.email, "editor")).searchParams.get("token")!;
    await expect(acceptInvite(other, token)).rejects.toThrow("different email"); await acceptInvite(g, token); await expect(acceptInvite(g, token)).rejects.toThrow("was used");
    const s = await createSession(g.userId); await switchWorkspace(s.token, g.userId, o.workspaceId); expect(await resolveSession(s.token)).toMatchObject({ workspaceId: o.workspaceId, role: "editor" });
    await expect(switchWorkspace(s.token, g.userId, other.workspaceId)).rejects.toThrow("not a member");
    await removeMember(o, g.userId); expect((await resolveSession(s.token))!.workspaceId).toBe(g.workspaceId); await expect(removeMember(o, o.userId)).rejects.toThrow();
  });
  it("deletes an account and all of its data", async () => { const a = await workspaceWithSite({}); await expect(deleteAccount(a.c, "wrong")).rejects.toThrow(); await deleteAccount(a.c, "correct horse battery"); for (const n of ["products", "sites", "contents", "audit_log", "jobs"]) expect((await system()`select count(*)::int as n from ${system()(n)} where workspace_id = ${a.ws}`)[0].n, n).toBe(0); expect((await system()`select 1 from users where id = ${a.c.userId}`).length).toBe(0); });
});
