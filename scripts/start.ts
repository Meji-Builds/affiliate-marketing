import { spawn } from "node:child_process"; import { closeDb } from "@/core/db"; import { env } from "@/core/env"; import { migrate } from "@/core/migrate"; import { ensureOwner } from "@/modules/bootstrap";
/** Runs everything in one container, for hosts that offer a single service: migrations, the owner's account, then the web server and the worker. */
const say = (msg: string, more = {}) => console.log(JSON.stringify({ t: new Date().toISOString(), level: "info", msg, ...more }));
if (env.missing.length) say("settings missing, so the setup page is shown", { missing: env.missing });
else {
  try { await migrate(env.systemUrl, process.env.APP_DB_PASSWORD); say("migrations applied"); say("owner account", { state: await ensureOwner() }); } catch (e) { console.error(`Could not start: ${e instanceof Error ? e.message : e}`); process.exit(1); }
  await closeDb();
}
const run = (file: string) => spawn(process.execPath, [file], { stdio: "inherit" }), kids = [run("server.js"), ...(env.missing.length ? [] : [run("dist/worker.mjs")])]; let closing = false, code = 0;
const stop = (c: number) => { if (closing) return; closing = true; code = c; for (const k of kids) k.kill("SIGTERM"); };
// If either process ends, stop both, so the host restarts the pair instead of running half of it.
let left = kids.length; for (const k of kids) k.on("exit", (c) => { stop(c || 1); if (--left === 0) process.exit(code); });
for (const s of ["SIGTERM", "SIGINT"] as const) process.on(s, () => stop(0));
