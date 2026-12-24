import { SpanStatusCode, trace, type Attributes } from "@opentelemetry/api";
/** Runs work inside a span. Without an exporter configured, the API is a no-op and this costs nothing. */
export const span = <T>(name: string, attributes: Attributes, fn: () => Promise<T>): Promise<T> => trace.getTracer("affiliateos").startActiveSpan(name, { attributes }, async (s) => {
  try { return await fn(); } catch (e) { s.recordException(e as Error); s.setStatus({ code: SpanStatusCode.ERROR }); throw e; } finally { s.end(); }
});
export async function startTelemetry(service: string) {
  if (!process.env.OTEL_EXPORTER_OTLP_ENDPOINT) return async () => {};
  const { NodeSDK } = await import("@opentelemetry/sdk-node"), { OTLPTraceExporter } = await import("@opentelemetry/exporter-trace-otlp-http");
  const sdk = new NodeSDK({ serviceName: service, traceExporter: new OTLPTraceExporter() }); sdk.start(); return () => sdk.shutdown();
}
