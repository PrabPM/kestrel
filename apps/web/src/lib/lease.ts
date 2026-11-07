import { randomUUID } from "node:crypto";
import { and, eq, sql } from "drizzle-orm";
import { getDb, schema } from "./db";

/**
 * Leases, so that with several servers one of them runs the background work (the scheduler, a refresh)
 * and the others leave it be. A lease lapses on its own if its holder dies.
 */
export const INSTANCE: string = randomUUID();

export async function lease(name: string, ms: number, holder: string = INSTANCE): Promise<boolean> {
  const db = await getDb();
  const key = `lease:${name}`;
  const now = Date.now();
  const value = { holder, until: now + ms };
  const took = await db.update(schema.discoveryState).set({ value, updatedAt: new Date() })
    .where(and(eq(schema.discoveryState.key, key), sql`(((${schema.discoveryState.value})->>'until')::bigint < ${now} or (${schema.discoveryState.value})->>'holder' = ${holder})`))
    .returning({ key: schema.discoveryState.key });
  if (took.length) return true;
  const made = await db.insert(schema.discoveryState).values({ key, value }).onConflictDoNothing().returning({ key: schema.discoveryState.key });
  return made.length > 0;
}

export async function release(name: string, holder: string = INSTANCE): Promise<void> {
  const db = await getDb();
  await db.delete(schema.discoveryState).where(and(eq(schema.discoveryState.key, `lease:${name}`), sql`(${schema.discoveryState.value})->>'holder' = ${holder}`));
}

export async function readState<T>(key: string): Promise<{ value: T; at: Date } | null> {
  const db = await getDb();
  const [row] = await db.select().from(schema.discoveryState).where(eq(schema.discoveryState.key, key)).limit(1);
  return row ? { value: row.value as unknown as T, at: row.updatedAt } : null;
}

export async function writeState(key: string, value: unknown): Promise<void> {
  const db = await getDb();
  await db.insert(schema.discoveryState).values({ key, value: value as Record<string, unknown> })
    .onConflictDoUpdate({ target: schema.discoveryState.key, set: { value: value as Record<string, unknown>, updatedAt: new Date() } });
}
