import { closeDb } from "@/core/db";
import { startTelemetry } from "@/core/telemetry";
import { startWorker } from "./runtime";
const flush = await startTelemetry("affiliateos-worker"), stop = startWorker(); let closing = false;
for (const s of ["SIGTERM", "SIGINT"] as const) process.on(s, async () => { if (closing) process.exit(1); closing = true; await stop(); await flush(); await closeDb(); process.exit(0); });
