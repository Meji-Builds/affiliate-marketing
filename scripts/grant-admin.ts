import { closeDb, system } from "@/core/db";
/** npm run admin:grant -- you@example.com   Gives the owner console, and lifts plan limits on the workspaces that person owns. */
const email = process.argv[2]; if (!email) { console.error("Usage: npm run admin:grant -- <email>"); process.exit(1); }
const [u] = await system()`update users set is_superadmin = true where email = ${email} returning id, name`;
if (!u) { console.error("No user has that email address. Register in the app first."); process.exitCode = 1; }
else { const w = await system()`update workspaces set kind = 'owner' where id in (select workspace_id from memberships where user_id = ${u.id} and role = 'owner') returning name`; console.log(`${u.name} is now an owner. Owner workspaces: ${w.map((x) => x.name).join(", ")}`); }
await closeDb();
