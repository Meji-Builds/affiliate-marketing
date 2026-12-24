import { cache } from "react";
import { cookies, headers } from "next/headers";
import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { tenant, type Tx } from "@/core/db";
import { UserError } from "@/core/errors";
import { hasRole, resolveSession, SESSION_COOKIE, type Ctx, type Role } from "@/modules/auth";
import { env } from "@/core/env";
import { publicError } from "./request";

export const session = cache(async () => resolveSession((await cookies()).get(SESSION_COOKIE)?.value));
/** The signed-in user, or a redirect to sign in that returns here afterwards. */
export async function requireCtx(): Promise<Ctx> {
  const c = await session(); if (c) return c;
  redirect(`/login?next=${encodeURIComponent((await headers()).get("x-path") ?? "/app")}`);
}
export async function requireAdmin() { const c = await requireCtx(); if (!c.superadmin) notFound(); return c; }
/** Reads workspace data for a page, confined to the signed-in workspace. */
export async function load<T>(fn: (tx: Tx, c: Ctx) => Promise<T>): Promise<{ c: Ctx; d: T }> { const c = await requireCtx(); return { c, d: await tenant(c.workspaceId, (tx) => fn(tx, c)) }; }

export type Res = { ok: boolean; message?: string; redirect?: string; data?: any };
/** Every mutation from the interface passes here: session, role, one tenant transaction, safe errors, refresh. */
export async function act(min: Role, fn: (tx: Tx, c: Ctx) => Promise<Partial<Res> | string | void>): Promise<Res> {
  try {
    const c = await session(); if (!c) return { ok: false, message: "Your session ended. Sign in again.", redirect: "/login" };
    if (!hasRole(c.role, min)) throw new UserError(`This needs the ${min} role. Yours is ${c.role}.`, 403);
    const r = await tenant(c.workspaceId, (tx) => fn(tx, c));
    revalidatePath("/", "layout"); return { ok: true, ...(typeof r === "string" ? { message: r } : r) };
  } catch (e) { return { ok: false, message: publicError(e, "action").message }; }
}
/** For work outside a tenant transaction: accounts, billing, platform administration, slow external calls. */
export async function actPlain(fn: (c: Ctx) => Promise<Partial<Res> | string | void>, o: { min?: Role; admin?: boolean } = {}): Promise<Res> {
  try {
    const c = await session(); if (!c) return { ok: false, message: "Your session ended. Sign in again.", redirect: "/login" };
    if (o.admin && !c.superadmin) throw new UserError("Not found", 404);
    if (o.min && !hasRole(c.role, o.min)) throw new UserError(`This needs the ${o.min} role. Yours is ${c.role}.`, 403);
    const r = await fn(c); revalidatePath("/", "layout"); return { ok: true, ...(typeof r === "string" ? { message: r } : r) };
  } catch (e) { return { ok: false, message: publicError(e, "action").message }; }
}
export async function setSession(s: { token: string; expires: Date }) {
  (await cookies()).set(SESSION_COOKIE, s.token, { httpOnly: true, sameSite: "lax", secure: env.appUrl.startsWith("https"), path: "/", expires: s.expires });
}
export const str = (f: FormData, k: string) => String(f.get(k) ?? "").trim();
export const opt = (f: FormData, k: string) => str(f, k) || null;
export const num = (f: FormData, k: string) => { const v = str(f, k); if (!v) return null; const n = Number(v); if (!Number.isFinite(n)) throw new UserError(`"${v}" is not a number`); return n; };
export const moneyIn = (f: FormData, k: string) => { const n = num(f, k); return n == null ? null : Math.round(n * 100); };
/** A CSV from either the file field or the pasted text field. */
export async function csvIn(f: FormData) { const file = f.get("file"); const t = file instanceof File && file.size ? await file.text() : str(f, "text"); if (!t.trim()) throw new UserError("Choose a CSV file or paste its contents."); if (t.length > 11_000_000) throw new UserError("The file is larger than 11 MB. Split it and import the parts."); return t; }
