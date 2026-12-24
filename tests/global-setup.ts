import postgres from "postgres";
import { migrate } from "../src/core/migrate";
/** Builds one migrated template database. Each integration file clones it, so files run in parallel in isolation. */
export const ADMIN = process.env.TEST_PG_URL ?? "postgres://postgres:postgres@localhost:5432/postgres";
export default async function () {
  const sql = postgres(ADMIN, { max: 1, onnotice: () => {} });
  for (const d of await sql`select datname from pg_database where datname like 'aos_test_%'`) await sql.unsafe(`drop database if exists "${d.datname}" with (force)`);
  await sql.unsafe("create database aos_test_template"); await sql.end();
  const u = new URL(ADMIN); u.pathname = "/aos_test_template"; await migrate(u.href, process.env.APP_DB_PASSWORD ?? "devpass");
}
