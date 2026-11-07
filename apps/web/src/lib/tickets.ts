import { randomUUID } from "node:crypto";
import { and, eq, lt } from "drizzle-orm";
import { getDb, schema } from "./db";

/**
 * Work that outlasts one request. The server that took the request does the work and writes the result
 * here; whichever server the client's next poll reaches reads it. Kept fifteen minutes.
 */
export type Ticket<T> = { state: "pending" } | { state: "done"; result: T } | { state: "failed"; error: string; status: number } | { state: "missing" };

export async function openTicket(userId: string, kind: string): Promise<string> {
  const db = await getDb();
  const id = randomUUID();
  await db.insert(schema.tickets).values({ id, userId, kind });
  if (Math.random() < 0.05) await db.delete(schema.tickets).where(lt(schema.tickets.createdAt, new Date(Date.now() - 15 * 60_000))).catch(() => {});
  return id;
}

export async function closeTicket(id: string, result: unknown): Promise<void> {
  await (await getDb()).update(schema.tickets).set({ result: result ?? null }).where(eq(schema.tickets.id, id));
}

export async function failTicket(id: string, error: string, status = 502): Promise<void> {
  await (await getDb()).update(schema.tickets).set({ error, status }).where(eq(schema.tickets.id, id));
}

/** Reads a ticket, and forgets it once it is finished. */
export async function takeTicket<T>(id: string, userId: string): Promise<Ticket<T>> {
  const db = await getDb();
  const [t] = await db.select().from(schema.tickets).where(and(eq(schema.tickets.id, id), eq(schema.tickets.userId, userId))).limit(1);
  if (!t) return { state: "missing" };
  if (t.error) { await db.delete(schema.tickets).where(eq(schema.tickets.id, id)); return { state: "failed", error: t.error, status: t.status ?? 502 }; }
  if (t.result == null) return { state: "pending" };
  await db.delete(schema.tickets).where(eq(schema.tickets.id, id));
  return { state: "done", result: t.result as T };
}
