/** Environment access. Values are read lazily so builds and tests do not need every variable. */
export const env = {
  get appUrl() { return (process.env.APP_URL ?? "http://localhost:3000").replace(/\/$/, ""); },
  get sitesDomain() { return process.env.SITES_DOMAIN || null; },
  get trustedProxies() { return Number(process.env.TRUSTED_PROXIES ?? 0) || 0; },
  get testBilling() { return process.env.ALLOW_TEST_BILLING === "1"; },
  required(name: string) {
    const v = process.env[name];
    if (!v) throw new Error(`${name} is not set`);
    return v;
  },
};
