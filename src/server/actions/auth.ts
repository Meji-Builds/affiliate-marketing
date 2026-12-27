"use server";
import { cookies, headers } from "next/headers";
import { system } from "@/core/db";
import { acceptInvite, changePassword, createWorkspace, deleteAccount, login, logout, mayRegister, register, requestReset, resetPassword, SESSION_COOKIE, switchWorkspace, verifyEmail, createSession } from "@/modules/auth";
import { setSubscription } from "@/modules/distribution";
import { UserError } from "@/core/errors";
import { actPlain, setSession, str, type Res } from "@/server/ctx";
import { clientIp, publicError } from "@/server/request";

const safeNext = (v: string) => (/^\/(?![/\\])/.test(v) ? v : "/app");
async function open(f: () => Promise<Partial<Res> | void>): Promise<Res> { try { return { ok: true, ...(await f()) }; } catch (e) { return { ok: false, message: publicError(e, "auth").message }; } }
const token = async () => (await cookies()).get(SESSION_COOKIE)?.value;

export const signUp = async (next: string, ref: string, f: FormData) => open(async () => {
  if (!(await mayRegister(str(f, "email"), next))) throw new UserError("Sign-ups are closed. Ask the owner for an invitation.");
  const h = await headers(), id = await register({ email: str(f, "email"), name: str(f, "name"), password: String(f.get("password") ?? ""), workspace: str(f, "workspace"), ref: ref || undefined, ip: clientIp(h) });
  await setSession(await createSession(id, h.get("user-agent") ?? undefined)); return { redirect: safeNext(next) };
});
export const signIn = async (next: string, f: FormData) => open(async () => {
  const h = await headers(); await setSession(await login({ email: str(f, "email"), password: String(f.get("password") ?? ""), ip: clientIp(h), userAgent: h.get("user-agent") ?? undefined }));
  return { redirect: safeNext(next) };
});
export const signOut = async () => open(async () => { const t = await token(); if (t) await logout(t); (await cookies()).delete(SESSION_COOKIE); return { redirect: "/login" }; });
export const askReset = async (f: FormData) => open(async () => { await requestReset(str(f, "email"), clientIp(await headers())); return { message: "If that address has an account, a reset link is on its way." }; });
export const doReset = async (t: string, f: FormData) => open(async () => { await resetPassword(t, String(f.get("password") ?? "")); return { message: "Password changed. Sign in with the new one.", redirect: "/login" }; });
export const doVerify = async (t: string) => open(async () => { await verifyEmail(t); return { message: "Your email address is confirmed.", redirect: "/app" }; });
export const doAccept = async (t: string) => actPlain(async (c) => { await acceptInvite(c, t); return { message: "You joined the workspace.", redirect: "/app" }; });
export const switchTo = async (id: string) => actPlain(async (c) => { await switchWorkspace((await token())!, c.userId, id); return { redirect: "/app" }; });
export const newWorkspace = async (f: FormData) => actPlain(async (c) => { const id = await createWorkspace(c.userId, str(f, "name")); await switchWorkspace((await token())!, c.userId, id); return { message: "Workspace created", redirect: "/app" }; });
export const setPassword = async (f: FormData) => actPlain(async (c) => { await changePassword(c.userId, String(f.get("current") ?? ""), String(f.get("password") ?? ""), (await token())!); return "Password changed. Other devices were signed out."; });
export const setTheme = async (theme: string) => actPlain(async (c) => { if (!["system", "light", "dark"].includes(theme)) throw new UserError("Unknown theme"); await system()`update users set theme = ${theme} where id = ${c.userId}`; });
export const setName = async (f: FormData) => actPlain(async (c) => { const n = str(f, "name"); if (!n) throw new UserError("Enter your name."); await system()`update users set name = ${n.slice(0, 100)} where id = ${c.userId}`; return "Saved"; });
export const removeAccount = async (f: FormData) => actPlain(async (c) => { await deleteAccount(c, String(f.get("password") ?? "")); (await cookies()).delete(SESSION_COOKIE); return { redirect: "/" }; });
export const subscription = async (t: string, to: "active" | "unsubscribed") => open(async () => { const s = await setSubscription(t, to); if (!s) throw new UserError("This link is no longer valid."); return { message: to === "active" ? `You are subscribed to ${s}.` : `You will get no more emails from ${s}.` }; });
