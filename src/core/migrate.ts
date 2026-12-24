import { readdir, readFile } from "node:fs/promises";
import { createHash } from "node:crypto";
import path from "node:path";
import postgres from "postgres";

/** Applies pending SQL migrations in order. Each runs in its own transaction and is checksummed. */
export async function migrate(url: string, appPassword?: string) {
  if (!url) throw new Error("DATABASE_SYSTEM_URL is not set");
  const sql = postgres(url, { max: 1, onnotice: () => {} });
  try {
    await sql`select pg_advisory_lock(727001)`;
    await sql`create table if not exists schema_migrations (name text primary key, checksum text not null, applied_at timestamptz not null default now())`;
    const dir = path.join(process.cwd(), "db/migrations");
    for (const name of (await readdir(dir)).filter((f) => f.endsWith(".sql")).sort()) {
      const body = await readFile(path.join(dir, name), "utf8");
      const checksum = createHash("sha256").update(body).digest("hex");
      const [done] = await sql`select checksum from schema_migrations where name = ${name}`;
      if (done) {
        if (done.checksum !== checksum) throw new Error(`Migration ${name} was edited after it was applied`);
        continue;
      }
      await sql.begin(async (tx) => {
        await tx.unsafe(body);
        await tx`insert into schema_migrations (name, checksum) values (${name}, ${checksum})`;
      });
    }
    // DDL cannot take bind parameters, so let the server quote the password literal.
    if (appPassword) {
      const [{ stmt }] = await sql`select format('alter role affiliateos_app with login password %L', ${appPassword}::text) as stmt`;
      await sql.unsafe(stmt);
    }
  } finally {
    await sql.end();
  }
}
