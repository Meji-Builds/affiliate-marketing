import { system } from "@/core/db"; import { register } from "./auth";
/**
 * Creates the owner's account from OWNER_EMAIL and OWNER_PASSWORD, for hosts without a shell. It runs before the server accepts visitors.
 * An account that already exists is never changed or promoted, so nobody gains access by registering the address first.
 */
export async function ensureOwner(email = process.env.OWNER_EMAIL?.trim().toLowerCase(), password = process.env.OWNER_PASSWORD) {
  if (!email) return "none";
  const [u] = await system()`select is_superadmin from users where email = ${email}`; if (u) return u.is_superadmin ? "ready" : "taken";
  if (!password) throw new Error("OWNER_PASSWORD is not set");
  const id = await register({ email, password, name: email.split("@")[0], workspace: "My workspace", ip: "setup" });
  await system().begin(async (tx) => { await tx`update users set is_superadmin = true where id = ${id}`; await tx`update workspaces set kind = 'owner' where id in (select workspace_id from memberships where user_id = ${id} and role = 'owner')`; });
  return "created";
}
