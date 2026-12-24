import { migrate } from "../src/core/migrate";
await migrate(process.env.DATABASE_SYSTEM_URL ?? "", process.env.APP_DB_PASSWORD);
console.log("migrations applied");
process.exit(0);
