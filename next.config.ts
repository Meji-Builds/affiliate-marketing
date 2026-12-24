import type { NextConfig } from "next";

export default {
  output: "standalone",
  poweredByHeader: false,
  // Published sites use folder-style addresses, so slashes are handled by the route that serves them.
  skipTrailingSlashRedirect: true,
  serverExternalPackages: ["postgres", "@opentelemetry/sdk-node", "@opentelemetry/exporter-trace-otlp-http"],
  experimental: { serverActions: { bodySizeLimit: "12mb" } },
} satisfies NextConfig;
