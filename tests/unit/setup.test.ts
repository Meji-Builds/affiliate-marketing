import { afterEach, describe, expect, it, vi } from "vitest"; import { NextRequest } from "next/server"; import { proxy } from "@/proxy"; import { env } from "@/core/env";
const get = (path: string) => proxy(new NextRequest(`http://app.test${path}`, { headers: { host: "app.test" } }));
afterEach(() => vi.unstubAllEnvs());
describe("an install without its settings", () => {
  it("names what is missing instead of failing", async () => { for (const n of ["DATABASE_SYSTEM_URL", "DATABASE_URL"]) vi.stubEnv(n, ""); vi.stubEnv("ENCRYPTION_KEY", "secret-value"); const r = get("/"), t = await r.text(); expect(r.status).toBe(503); expect(t).toContain("DATABASE_SYSTEM_URL"); expect(t).not.toContain("ENCRYPTION_KEY"); expect(t).not.toContain("secret-value"); });
  it("still answers health checks", () => { vi.stubEnv("DATABASE_URL", ""); expect(get("/api/health/live").status).toBe(200); });
  it("serves normally once complete", () => { for (const n of ["DATABASE_SYSTEM_URL", "DATABASE_URL", "ENCRYPTION_KEY"]) vi.stubEnv(n, "x"); expect(get("/").status).toBe(200); });
  it("uses Vercel's address only when APP_URL is not set", () => { vi.stubEnv("VERCEL_PROJECT_PRODUCTION_URL", "x.vercel.app"); expect(env.appUrl).toBe("http://app.test"); vi.stubEnv("APP_URL", ""); expect(env.appUrl).toBe("https://x.vercel.app"); });
});
