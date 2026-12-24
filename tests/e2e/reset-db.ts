import postgres from "postgres"; import { migrate } from "../../src/core/migrate";
const url = new URL(process.env.DATABASE_SYSTEM_URL!), name = url.pathname.slice(1); if (!name.endsWith("_e2e")) throw new Error("Refusing to reset a database whose name does not end in _e2e");
const a = new URL(url); a.pathname = "/postgres"; const sql = postgres(a.href, { max: 1, onnotice: () => {} }); await sql.unsafe(`drop database if exists "${name}" with (force)`); await sql.unsafe(`create database "${name}"`); await sql.end();
await migrate(url.href, process.env.APP_DB_PASSWORD); process.exit(0);
