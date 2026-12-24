import { closeDb } from "@/core/db";
import { startWorker } from "./runtime";
const stop = startWorker(); let closing = false;
for (const s of ["SIGTERM", "SIGINT"] as const) process.on(s, async () => { if (closing) process.exit(1); closing = true; await stop(); await closeDb(); process.exit(0); });
