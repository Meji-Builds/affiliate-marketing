import { cpSync } from "node:fs";
import { spawn, execFileSync, type ChildProcess } from "node:child_process";
import { e2eEnv } from "../../playwright.config";
/** Order matters: reset the database, then start the worker. The web server starts by itself and connects on first use. */
export default async function () {
  const env = { ...process.env, ...e2eEnv }; execFileSync("npx", ["tsx", "tests/e2e/reset-db.ts"], { env, stdio: "inherit" });
  // The standalone server is what the Docker image runs, so it is what gets tested.
  cpSync(".next/static", ".next/standalone/.next/static", { recursive: true }); cpSync("public", ".next/standalone/public", { recursive: true });
  const web = spawn("node", [".next/standalone/server.js"], { env: { ...env, PORT: "3100", HOSTNAME: "0.0.0.0" }, stdio: ["ignore", "ignore", "inherit"], detached: true }), worker = spawn("npx", ["tsx", "src/worker/index.ts"], { env, stdio: "ignore", detached: true });
  const stop = (p: ChildProcess) => { try { process.kill(-p.pid!, "SIGKILL"); } catch {} };
  for (let i = 0; ; i++) { try { if ((await (await fetch(`${e2eEnv.APP_URL}/api/health/ready`)).json()).worker === "ok") break; } catch {} if (i > 60) { stop(web); stop(worker); throw new Error("The app did not start. Run `npm run build` first."); } await new Promise((r) => setTimeout(r, 500)); }
  for (const sig of ["SIGTERM", "SIGINT"] as const) process.once(sig, () => { stop(web); stop(worker); process.exit(1); });
  return () => { stop(web); stop(worker); };
}
