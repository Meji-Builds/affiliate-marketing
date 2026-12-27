/** Environment access. Values are read lazily so builds and tests do not need every variable. */
export const env = {
  /** Render and Vercel name their own address, so an install there answers before APP_URL is set. */
  get appUrl() { const v = process.env.VERCEL_PROJECT_PRODUCTION_URL; return (process.env.APP_URL || process.env.RENDER_EXTERNAL_URL || process.env.DEFAULT_APP_URL || (v ? `https://${v}` : "http://localhost:3000")).replace(/\/$/, ""); },
  /** The full-access login. Neon's pooled address drops session locks and settings, so its direct address is used, with the certificate checked. */
  get systemUrl() {
    const v = env.required("DATABASE_SYSTEM_URL").trim(); if (!URL.canParse(v)) throw new Error("DATABASE_SYSTEM_URL is not a database address. It starts with postgresql://");
    const u = new URL(v); if (!u.hostname.endsWith(".neon.tech")) return u.href;
    u.hostname = u.hostname.replace(/-pooler(?=\.)/, ""); u.searchParams.set("sslmode", "verify-full"); return u.href;
  },
  /** With SIGNUPS=closed only invited people can register. */
  get signupsClosed() { return process.env.SIGNUPS === "closed"; },
  /** The restricted login. Without DATABASE_URL it is the system address with the app role and APP_DB_PASSWORD. */
  get databaseUrl() {
    if (process.env.DATABASE_URL) return process.env.DATABASE_URL;
    const u = new URL(env.systemUrl); u.username = "affiliateos_app"; u.password = encodeURIComponent(env.required("APP_DB_PASSWORD")); return u.href;
  },
  /** Settings the app cannot run without. */
  get missing() { const has = (n: string) => !!process.env[n]; return ["DATABASE_SYSTEM_URL", ...(has("DATABASE_URL") ? [] : ["APP_DB_PASSWORD"]), "ENCRYPTION_KEY"].filter((n) => !has(n)); },
  /** A header the hosting proxy always overwrites with the visitor's address, such as cf-connecting-ip. */
  get clientIpHeader() { return process.env.CLIENT_IP_HEADER || null; },
  get sitesDomain() { return process.env.SITES_DOMAIN || null; },
  get trustedProxies() { return Number(process.env.TRUSTED_PROXIES ?? 0) || 0; },
  get testBilling() { return process.env.ALLOW_TEST_BILLING === "1"; },
  required(name: string) {
    const v = process.env[name];
    if (!v) throw new Error(`${name} is not set`);
    return v;
  },
};
