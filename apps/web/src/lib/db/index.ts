import fs from "node:fs";
import path from "node:path";
import { PGlite } from "@electric-sql/pglite";
import { drizzle } from "drizzle-orm/pglite";
import { migrate } from "drizzle-orm/pglite/migrator";
import * as schema from "./schema";

/**
 * One Postgres dialect everywhere. Development uses PGlite (Postgres compiled
 * to WASM, stored under .data/) so there is nothing to install; production
 * sets DATABASE_URL and gets a real server. Queries are identical.
 */
export type DB = ReturnType<typeof drizzle<typeof schema>>;

const migrationsFolder = path.join(process.cwd(), "drizzle");
const g = globalThis as unknown as { __kestrelDb?: Promise<DB> };

async function init(): Promise<DB> {
  if (process.env.DATABASE_URL) {
    const { default: postgres } = await import("postgres");
    const pg = await import("drizzle-orm/postgres-js");
    const { migrate: migratePg } = await import("drizzle-orm/postgres-js/migrator");
    const db = pg.drizzle(postgres(process.env.DATABASE_URL, { max: 5 }), { schema });
    await migratePg(db, { migrationsFolder });
    return db as unknown as DB;
  }
  // KESTREL_PGLITE=memory:// gives tests a throwaway database.
  const dir = process.env.KESTREL_PGLITE || path.join(process.cwd(), ".data", "pg");
  if (!dir.startsWith("memory://")) fs.mkdirSync(dir, { recursive: true });
  const db = drizzle(new PGlite(dir), { schema });
  await migrate(db, { migrationsFolder });
  return db;
}

/** Cached on globalThis so dev hot-reloads reuse the single PGlite instance (it is single-connection). */
export const getDb = (): Promise<DB> => (g.__kestrelDb ??= init());
export { schema };
