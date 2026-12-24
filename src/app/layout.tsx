import "./globals.css";
import type { Metadata, Viewport } from "next";
import localFont from "next/font/local";
import { headers } from "next/headers";
import { session } from "@/server/ctx";
import { env } from "@/core/env";
import { Toasts } from "@/ui/client";

const app = localFont({ variable: "--font-app", display: "swap", src: [{ path: "./fonts/instrument-sans-latin-wght-normal.woff2", weight: "400 700" }] });
export const generateMetadata = (): Metadata => ({ metadataBase: new URL(env.appUrl), title: { default: "AffiliateOS", template: "%s · AffiliateOS" }, description: "Run affiliate websites from research to payout, with automation you control." });
export const viewport: Viewport = { width: "device-width", initialScale: 1, themeColor: [{ media: "(prefers-color-scheme: light)", color: "#f3f5f5" }, { media: "(prefers-color-scheme: dark)", color: "#101212" }] };

export default async function Root({ children }: { children: React.ReactNode }) {
  // Reading a header makes every page render per request, which the script nonce depends on.
  await headers(); const c = await session().catch(() => null);
  return <html lang="en" className={app.variable} data-theme={c?.theme === "light" || c?.theme === "dark" ? c.theme : undefined}><body>{children}<Toasts /></body></html>;
}
