import { defineConfig, devices } from "@playwright/test";
const port = 3100, db = "postgres://postgres:postgres@localhost:5432/affiliateos_e2e";
export const e2eEnv = {
  DATABASE_SYSTEM_URL: process.env.E2E_DATABASE_URL ?? db, APP_DB_PASSWORD: process.env.APP_DB_PASSWORD ?? "devpass", DATABASE_URL: (process.env.E2E_DATABASE_URL ?? db).replace(/\/\/[^@]+@/, `//affiliateos_app:${process.env.APP_DB_PASSWORD ?? "devpass"}@`),
  ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"), APP_URL: `http://localhost:${port}`, ALLOW_TEST_BILLING: "1", AI_PROVIDER: "", RESEND_API_KEY: "", STRIPE_SECRET_KEY: "", PAYSTACK_SECRET_KEY: "", TRUSTED_PROXIES: "0",
};
/** Runs against the production build (`npm run build` first) with a database of its own and a real worker process. */
export default defineConfig({
  testDir: "tests/e2e", globalSetup: "./tests/e2e/global.ts", timeout: 60_000, expect: { timeout: 6_000 }, workers: 1, fullyParallel: false, retries: 0, reporter: [["list"]],
  use: { baseURL: e2eEnv.APP_URL, trace: "retain-on-failure", userAgent: devices["Desktop Chrome"].userAgent, viewport: { width: 1360, height: 850 } },
  projects: [{ name: "chromium" }],
});
