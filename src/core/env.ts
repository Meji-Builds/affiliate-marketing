/** Environment access. Values are read lazily so builds and tests do not need every variable. */
export const env = {
  /** Vercel names its own address, so an install there answers before APP_URL is set. */
  get appUrl() { const v = process.env.VERCEL_PROJECT_PRODUCTION_URL; return (process.env.APP_URL || (v ? `https://${v}` : "http://localhost:3000")).replace(/\/$/, ""); },
  /** Settings the app cannot run without. */
  get missing() { return ["DATABASE_SYSTEM_URL", "DATABASE_URL", "ENCRYPTION_KEY"].filter((n) => !process.env[n]); },
  get sitesDomain() { return process.env.SITES_DOMAIN || null; },
  get trustedProxies() { return Number(process.env.TRUSTED_PROXIES ?? 0) || 0; },
  get testBilling() { return process.env.ALLOW_TEST_BILLING === "1"; },
  required(name: string) {
    const v = process.env[name];
    if (!v) throw new Error(`${name} is not set`);
    return v;
  },
};
