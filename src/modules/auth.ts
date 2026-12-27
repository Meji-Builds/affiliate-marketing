import { system, tenant, isUniqueViolation } from "@/core/db";
import { hashPassword, randomToken, sha256, verifyPassword } from "@/core/crypto";
import { UserError } from "@/core/errors";
import { audit, enforceRate, entitlements } from "@/core/platform";
import { env } from "@/core/env";
import { sendPlatformEmail } from "./email";

export type Role = "owner" | "admin" | "editor" | "viewer";
const RANK: Record<Role, number> = { viewer: 0, editor: 1, admin: 2, owner: 3 };
export const hasRole = (role: Role, min: Role) => RANK[role] >= RANK[min];

export type Ctx = {
  userId: string; email: string; name: string; theme: string; superadmin: boolean; emailVerified: boolean;
  workspaceId: string; workspaceName: string; workspaceKind: "owner" | "saas"; role: Role; actor: string; currency: string;
};

const SESSION_DAYS = 14;
export const SESSION_COOKIE = "aos_session";

function checkPassword(pw: string) {
  if (pw.length < 10) throw new UserError("Use at least 10 characters for your password.");
  if (pw.length > 200) throw new UserError("That password is too long.");
}

export async function register(i: { email: string; name: string; password: string; workspace: string; ref?: string; ip: string }) {
  await enforceRate(`register:${i.ip}`, 10, 3600);
  checkPassword(i.password);
  const email = i.email.trim().toLowerCase();
  if (!/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) throw new UserError("Enter a valid email address.");
  const hash = await hashPassword(i.password);
  let userId: string;
  try {
    userId = await system().begin(async (tx) => {
      const [u] = await tx`insert into users (email, name, password_hash) values (${email}, ${i.name.trim()}, ${hash}) returning id`;
      await createWorkspaceTx(tx, u.id, i.workspace.trim() || `${i.name.trim()}'s workspace`, i.ref);
      return u.id;
    });
  } catch (e) {
    if (isUniqueViolation(e)) throw new UserError("An account with that email already exists. Sign in instead.");
    throw e;
  }
  await sendToken(userId, email, "verify");
  return userId;
}

async function createWorkspaceTx(tx: Parameters<Parameters<ReturnType<typeof system>["begin"]>[1]>[0], userId: string, name: string, ref?: string) {
  const [w] = await tx`insert into workspaces (name) values (${name.slice(0, 80)}) returning id`;
  await tx`insert into memberships (workspace_id, user_id, role) values (${w.id}, ${userId}, 'owner')`;
  await tx`insert into subscriptions (workspace_id, plan_id, provider, status) values (${w.id}, 'free', 'none', 'free')`;
  if (ref) await tx`insert into referrals (referrer_workspace_id, referred_workspace_id) select id, ${w.id} from workspaces where referral_code = ${ref}
    and not exists (select 1 from memberships m where m.workspace_id = workspaces.id and m.user_id = ${userId})`;
  return w.id as string;
}
export async function createWorkspace(userId: string, name: string) {
  if (!name.trim()) throw new UserError("Name the workspace.");
  const [{ n }] = await system()`select count(*)::int as n from memberships where user_id = ${userId} and role = 'owner'`;
  if (n >= 10) throw new UserError("You can own up to 10 workspaces.");
  return system().begin((tx) => createWorkspaceTx(tx, userId, name.trim()));
}

// Verified against when the account does not exist, so response time does not reveal which emails are registered.
let decoy: Promise<string> | undefined;
export async function login(i: { email: string; password: string; ip: string; userAgent?: string }) {
  const email = i.email.trim().toLowerCase();
  await enforceRate(`login:${i.ip}`, 30, 900);
  await enforceRate(`login:${email}`, 10, 900);
  const [u] = await system()`select id, password_hash from users where email = ${email}`;
  const ok = await verifyPassword(i.password, u?.password_hash ?? (await (decoy ??= hashPassword(randomToken()))));
  if (!u || !ok) throw new UserError("Email or password is incorrect.", 401);
  return createSession(u.id, i.userAgent);
}

export async function createSession(userId: string, userAgent?: string) {
  const token = randomToken(), expires = new Date(Date.now() + SESSION_DAYS * 864e5);
  await system()`
    insert into sessions (token_hash, user_id, workspace_id, user_agent, expires_at)
    values (${sha256(token)}, ${userId}, (select workspace_id from memberships where user_id = ${userId} order by created_at limit 1), ${userAgent?.slice(0, 300) ?? null}, ${expires})`;
  return { token, expires };
}

export async function resolveSession(token: string | undefined): Promise<Ctx | null> {
  if (!token) return null;
  const [r] = await system()`
    select u.id, u.email, u.name, u.theme, u.is_superadmin, u.email_verified_at, m.role, w.id as wid, w.name as wname, w.kind, w.currency
    from sessions s join users u on u.id = s.user_id
    join lateral (select * from memberships where user_id = u.id order by (workspace_id = s.workspace_id) desc nulls last, created_at limit 1) m on true
    join workspaces w on w.id = m.workspace_id
    where s.token_hash = ${sha256(token)} and s.expires_at > now()`;
  if (!r) return null;
  return {
    userId: r.id, email: r.email, name: r.name, theme: r.theme, superadmin: r.is_superadmin, emailVerified: !!r.email_verified_at,
    workspaceId: r.wid, workspaceName: r.wname, workspaceKind: r.kind, role: r.role, actor: `user:${r.email}`, currency: r.currency,
  };
}
export const logout = (token: string) => system()`delete from sessions where token_hash = ${sha256(token)}`;

export async function switchWorkspace(token: string, userId: string, workspaceId: string) {
  const rows = await system()`
    update sessions set workspace_id = ${workspaceId} where token_hash = ${sha256(token)} and user_id = ${userId}
      and exists (select 1 from memberships where user_id = ${userId} and workspace_id = ${workspaceId}) returning 1`;
  if (!rows.length) throw new UserError("You are not a member of that workspace.", 403);
}
export const myWorkspaces = (userId: string) =>
  system()`select w.id, w.name, m.role from memberships m join workspaces w on w.id = m.workspace_id where m.user_id = ${userId} order by m.created_at`;

async function sendToken(userId: string, email: string, kind: "reset" | "verify") {
  const token = randomToken();
  await system()`insert into auth_tokens (token_hash, user_id, kind, expires_at) values (${sha256(token)}, ${userId}, ${kind}, ${new Date(Date.now() + (kind === "reset" ? 3600e3 : 7 * 864e5))})`;
  const url = `${env.appUrl}/${kind === "reset" ? "reset" : "verify"}?token=${token}`;
  await sendPlatformEmail(email, kind === "reset" ? "Reset your password" : "Confirm your email address",
    kind === "reset" ? `Use this link within an hour to set a new password:\n\n${url}\n\nIf you did not ask for this, ignore this message.` : `Confirm your email address:\n\n${url}`);
}
export async function requestReset(email: string, ip: string) {
  await enforceRate(`reset:${ip}`, 10, 3600);
  await enforceRate(`reset:${email.toLowerCase()}`, 3, 3600);
  const [u] = await system()`select id, email from users where email = ${email.trim()}`;
  if (u) await sendToken(u.id, u.email, "reset");
}
async function useToken(token: string, kind: "reset" | "verify") {
  const [t] = await system()`update auth_tokens set used_at = now() where token_hash = ${sha256(token)} and kind = ${kind} and used_at is null and expires_at > now() returning user_id`;
  if (!t) throw new UserError("That link has expired or was already used.");
  return t.user_id as string;
}
export async function resetPassword(token: string, password: string) {
  checkPassword(password);
  const hash = await hashPassword(password);
  const userId = await useToken(token, "reset");
  await system()`update users set password_hash = ${hash}, email_verified_at = coalesce(email_verified_at, now()) where id = ${userId}`;
  await system()`delete from sessions where user_id = ${userId}`;
}
export async function verifyEmail(token: string) {
  const userId = await useToken(token, "verify");
  await system()`update users set email_verified_at = now() where id = ${userId}`;
}
export async function changePassword(userId: string, current: string, next: string, keepToken: string) {
  checkPassword(next);
  await enforceRate(`pw:${userId}`, 10, 900);
  const [u] = await system()`select password_hash from users where id = ${userId}`;
  if (!(await verifyPassword(current, u.password_hash))) throw new UserError("Your current password is incorrect.");
  await system()`update users set password_hash = ${await hashPassword(next)} where id = ${userId}`;
  await system()`delete from sessions where user_id = ${userId} and token_hash <> ${sha256(keepToken)}`;
}

export async function invite(c: Ctx, email: string, role: Role) {
  if (!["admin", "editor", "viewer"].includes(role)) throw new UserError("Choose a role.");
  if (role === "admin" && c.role !== "owner") throw new UserError("Only the owner can add admins.", 403);
  const sys = system(), { e, planName } = await entitlements(sys, c.workspaceId);
  const [{ n }] = await sys`select (select count(*) from memberships where workspace_id = ${c.workspaceId})::int + (select count(*) from invites where workspace_id = ${c.workspaceId} and accepted_at is null and expires_at > now())::int as n`;
  if (e.members >= 0 && n >= e.members) throw new UserError(`Your ${planName} plan includes ${e.members} member${e.members === 1 ? "" : "s"}. Upgrade to add more.`, 402);
  const token = randomToken();
  await sys`insert into invites (token_hash, workspace_id, email, role, expires_at) values (${sha256(token)}, ${c.workspaceId}, ${email.trim()}, ${role}, now() + interval '7 days')`;
  const url = `${env.appUrl}/invite?token=${token}`;
  await sendPlatformEmail(email.trim(), `Join ${c.workspaceName}`, `${c.name} invited you to ${c.workspaceName}.\n\nAccept within 7 days:\n${url}`, c.workspaceId);
  await tenant(c.workspaceId, (tx) => audit(tx, c.workspaceId, c.actor, "member.invite", email, { role }));
  return url;
}
/** True when the address may register while sign-ups are closed: it holds an open invitation. */
export async function mayRegister(email: string, next: string) {
  if (!env.signupsClosed) return true;
  const token = next.startsWith("/invite?") ? new URLSearchParams(next.slice(8)).get("token") : null; if (!token) return false;
  return (await system()`select 1 from invites where token_hash = ${sha256(token)} and email = ${email.trim().toLowerCase()} and accepted_at is null and expires_at > now()`).length > 0;
}
export async function acceptInvite(c: { userId: string; email: string }, token: string) {
  return system().begin(async (tx) => {
    const [i] = await tx`update invites set accepted_at = now() where token_hash = ${sha256(token)} and accepted_at is null and expires_at > now() and email = ${c.email} returning workspace_id, role`;
    if (!i) throw new UserError("This invitation has expired, was used, or was sent to a different email address.");
    await tx`insert into memberships (workspace_id, user_id, role) values (${i.workspace_id}, ${c.userId}, ${i.role}) on conflict do nothing`;
    return i.workspace_id as string;
  });
}
export const members = (workspaceId: string) =>
  system()`select u.id, u.name, u.email, m.role from memberships m join users u on u.id = m.user_id where m.workspace_id = ${workspaceId} order by m.created_at`;
export async function removeMember(c: Ctx, userId: string) {
  const rows = await system()`delete from memberships where workspace_id = ${c.workspaceId} and user_id = ${userId} and role <> 'owner'
    and (${c.role === "owner"} or role <> 'admin') returning 1`;
  if (!rows.length) throw new UserError("You cannot remove that member.", 403);
  await tenant(c.workspaceId, (tx) => audit(tx, c.workspaceId, c.actor, "member.remove", userId));
}

/** Deletes the user, and every workspace they alone own, with all tenant data (foreign keys cascade). */
export async function deleteAccount(c: Ctx, password: string) {
  const [u] = await system()`select password_hash from users where id = ${c.userId}`;
  if (!(await verifyPassword(password, u.password_hash))) throw new UserError("Password is incorrect.");
  const paid = await system()`select 1 from subscriptions s join memberships m on m.workspace_id = s.workspace_id where m.user_id = ${c.userId} and m.role = 'owner' and s.status in ('active','trialing','past_due') and s.provider not in ('none') and not s.cancel_at_period_end`;
  if (paid.length) throw new UserError("Cancel your subscription first, so you are not billed for a deleted workspace.");
  await system().begin(async (tx) => {
    await tx`delete from workspaces where id in (select workspace_id from memberships where user_id = ${c.userId} and role = 'owner')`;
    await tx`delete from users where id = ${c.userId}`;
  });
}
