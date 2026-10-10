import { and, eq, gte, sql } from "drizzle-orm";
import { getDb, schema } from "./db";
import type { User } from "./auth";

/**
 * Autofill, the tracker, answer reuse and the job feed are free and unmetered.
 * Only the features that cost money to run are metered on the free plan.
 * Prices are the launch hypothesis from docs/market-research.md, not validated.
 */
export const PLANS = {
  free: { name: "Free", weekly: { draft: 15, tailor: 3, parse: 5 } },
  pro: { name: "Pro", weekly: { draft: Infinity, tailor: Infinity, parse: Infinity } },
} as const;

export const PRICING = [
  { id: "week", label: "Week pass", price: 12, cadence: "one week, does not renew" },
  { id: "month", label: "Monthly", price: 29, cadence: "per month" },
  { id: "quarter", label: "Quarterly", price: 69, cadence: "per 3 months" },
] as const;

type Kind = keyof (typeof PLANS)["free"]["weekly"];

export async function remaining(user: User, kind: Kind): Promise<number | null> {
  const limit = PLANS[user.plan].weekly[kind];
  if (limit === Infinity) return null;
  const db = await getDb();
  const since = new Date(Date.now() - 7 * 864e5);
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.usage)
    .where(and(eq(schema.usage.userId, user.id), eq(schema.usage.kind, kind), gte(schema.usage.createdAt, since)));
  return Math.max(0, limit - (row?.n ?? 0));
}

export async function spend(user: User, kind: Kind, n = 1): Promise<void> {
  const db = await getDb();
  await db.insert(schema.usage).values(Array.from({ length: n }, () => ({ userId: user.id, kind })));
}
