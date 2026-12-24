import postgres from "postgres";
import { env } from "./env";

export type Sql = postgres.Sql | postgres.TransactionSql;
export type Tx = postgres.TransactionSql;

const g = globalThis as unknown as { __aosSystem?: postgres.Sql; __aosApp?: postgres.Sql };
const options: postgres.Options<Record<string, postgres.PostgresType>> = {
  max: Number(process.env.DB_POOL ?? 15),
  idle_timeout: 30,
  onnotice: () => {},
  // bigint columns hold cents, micros and row ids, all far below 2^53.
  types: {
    bigint: { to: 20, from: [20], serialize: (v: unknown) => String(v), parse: (v: string) => Number(v) },
    numeric: { to: 1700, from: [1700], serialize: (v: unknown) => String(v), parse: (v: string) => Number(v) },
    date: { to: 1082, from: [1082], serialize: (v: unknown) => String(v), parse: (v: string) => v },
  },
};

/** Bypasses row level security. Only for sign-in, the queue, public serving, webhooks and super-admin. */
export function system(): postgres.Sql {
  return (g.__aosSystem ??= postgres(env.required("DATABASE_SYSTEM_URL"), options) as unknown as postgres.Sql);
}

/** Runs `fn` in a transaction confined by row level security to one workspace. */
export function tenant<T>(workspaceId: string, fn: (tx: Tx) => Promise<T>): Promise<T> {
  const app = (g.__aosApp ??= postgres(env.required("DATABASE_URL"), options) as unknown as postgres.Sql);
  return app.begin(async (tx) => {
    await tx`select set_config('app.workspace_id', ${workspaceId}, true)`;
    return fn(tx);
  }) as Promise<T>;
}

export async function closeDb() {
  await Promise.all([g.__aosSystem?.end({ timeout: 2 }), g.__aosApp?.end({ timeout: 2 })]);
  g.__aosSystem = g.__aosApp = undefined;
}

/** jsonb parameter helper that accepts any serialisable value. */
export const json = (sql: Sql, v: unknown) => sql.json((v ?? null) as postgres.JSONValue);

export const isUniqueViolation = (e: unknown) => (e as { code?: string })?.code === "23505";
