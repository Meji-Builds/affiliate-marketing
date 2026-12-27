import { afterEach, describe, expect, it, vi } from "vitest"; import { system } from "@/core/db"; import { ensureOwner } from "@/modules/bootstrap"; import { invite, login, mayRegister, register, resolveSession, createSession } from "@/modules/auth"; import { account, useDatabase } from "../helpers";
useDatabase(); afterEach(() => vi.unstubAllEnvs());
describe("first start", () => {
  it("creates the owner once and never touches the account again", async () => {
    expect(await ensureOwner("boss@example.test", "first passphrase 1")).toBe("created"); expect(await ensureOwner("boss@example.test", "another passphrase 2")).toBe("ready");
    await login({ email: "boss@example.test", password: "first passphrase 1", ip: "t" }); await expect(login({ email: "boss@example.test", password: "another passphrase 2", ip: "t" })).rejects.toThrow();
    const [w] = await system()`select w.kind from workspaces w join memberships m on m.workspace_id = w.id join users u on u.id = m.user_id where u.email = 'boss@example.test'`; expect(w.kind).toBe("owner");
  });
  it("does not promote an account someone else registered first", async () => { await register({ email: "early@example.test", password: "attacker passphrase", name: "E", workspace: "E", ip: "t" }); expect(await ensureOwner("early@example.test", "owner passphrase 1")).toBe("taken"); const [u] = await system()`select is_superadmin from users where email = 'early@example.test'`; expect(u.is_superadmin).toBe(false); });
  it("needs a password, and does nothing without an email", async () => { await expect(ensureOwner("a@example.test", "")).rejects.toThrow(/OWNER_PASSWORD/); await expect(ensureOwner("a@example.test", "short")).rejects.toThrow(/10 characters/); expect(await ensureOwner("", "")).toBe("none"); });
});
describe("closed sign-ups", () => {
  it("lets in only the person who was invited", async () => {
    const a = await account(), c = (await resolveSession((await createSession(a.userId)).token))!; await system()`update workspaces set kind = 'owner' where id = ${a.workspaceId}`;
    expect(await mayRegister("x@example.test", "/app")).toBe(true); vi.stubEnv("SIGNUPS", "closed"); expect(await mayRegister("x@example.test", "/app")).toBe(false);
    const u = new URL(await invite(c, "Guest@example.test", "editor")), next = u.pathname + u.search;
    expect(await mayRegister("guest@example.test", next)).toBe(true); expect(await mayRegister("other@example.test", next)).toBe(false); expect(await mayRegister("guest@example.test", "/invite?token=made-up")).toBe(false);
  });
});
