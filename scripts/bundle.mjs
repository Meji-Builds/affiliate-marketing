import { build } from "esbuild";
/** Bundles the worker and the command-line scripts so the image needs no TypeScript tooling. */
await build({ entryPoints: { worker: "src/worker/index.ts", migrate: "scripts/migrate.ts", start: "scripts/start.ts", "grant-admin": "scripts/grant-admin.ts" }, outdir: "dist", outExtension: { ".js": ".mjs" }, bundle: true, platform: "node", target: "node22", format: "esm", alias: { "@": "./src" }, sourcemap: "linked", logLevel: "warning",
  banner: { js: 'import { createRequire as __cr } from "node:module"; import { fileURLToPath as __fu } from "node:url"; import { dirname as __dn } from "node:path"; const require = __cr(import.meta.url), __filename = __fu(import.meta.url), __dirname = __dn(__filename);' } });
