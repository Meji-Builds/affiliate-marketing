import { defineConfig } from "vitest/config";
import path from "node:path";
export default defineConfig({
  resolve: { alias: { "@": path.resolve(import.meta.dirname, "src") } },
  test: { include: ["tests/{unit,integration,eval}/**/*.test.ts"], globalSetup: "tests/global-setup.ts", testTimeout: 30_000, hookTimeout: 60_000, env: { ENCRYPTION_KEY: Buffer.alloc(32, 7).toString("base64"), APP_URL: "http://app.test", DB_POOL: "8", ALLOW_TEST_BILLING: "1" } },
});
