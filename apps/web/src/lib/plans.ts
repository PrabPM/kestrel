import { and, eq, gte, sql } from "drizzle-orm";
import { getDb, schema } from "./db";
import type { User } from "./auth";
import { effectivePlan } from "./billing";
import { isOwner } from "./llm";

/**
 * Autofill, the tracker, answer reuse and the job feed are free and unmetered.
 * Only the features that cost money to run are metered on the free plan.
 * Prices are the launch hypothesis from docs/market-research.md, not validated.
 */
export const PLANS = {
  // agent: applications the AI agent works on (lib/agent). rate: postings the model rates (lib/jobs/rate.ts).
  free: { name: "Free", weekly: { draft: 15, tailor: 3, parse: 5, agent: 5, rate: 300 } },
  pro: { name: "Pro", weekly: { draft: Infinity, tailor: Infinity, parse: Infinity, agent: Infinity, rate: Infinity } },
} as const;

export const PRICING = [
  { id: "week", label: "Week pass", price: 12, cadence: "one week, does not renew" },
  { id: "month", label: "Monthly", price: 29, cadence: "per month" },
  { id: "quarter", label: "Quarterly", price: 69, cadence: "per 3 months" },
] as const;

type Kind = keyof (typeof PLANS)["free"]["weekly"];

export async function remaining(user: User, kind: Kind): Promise<number | null> {
  // The operator's own account runs on the operator's own keys: never metered.
  if (isOwner(user.email)) return null;
  const limit = PLANS[effectivePlan(user)].weekly[kind];
  if (limit === Infinity) return null;
  const db = await getDb();
  const since = new Date(Date.now() - 7 * 864e5);
  const [row] = await db
    .select({ n: sql<number>`count(*)::int` })
    .from(schema.usage)
    .where(and(eq(schema.usage.userId, user.id), eq(schema.usage.kind, kind), gte(schema.usage.createdAt, since)));
  return Math.max(0, limit - (row?.n ?? 0));
}

export async function spend(user: User, kind: Kind, n = 1, ref = ""): Promise<void> {
  const db = await getDb();
  if (ref) {
    // Once per thing in the week: the agent on page three of an application is still that one application.
    const since = new Date(Date.now() - 7 * 864e5);
    const [seen] = await db.select({ id: schema.usage.id }).from(schema.usage).where(and(eq(schema.usage.userId, user.id), eq(schema.usage.kind, kind), eq(schema.usage.ref, ref), gte(schema.usage.createdAt, since))).limit(1);
    if (seen) return;
  }
  await db.insert(schema.usage).values(Array.from({ length: n }, () => ({ userId: user.id, kind, ref })));
}

/** Has this thing already been counted this week (so using it again costs nothing)? */
export async function counted(user: User, kind: Kind, ref: string): Promise<boolean> {
  if (!ref) return false;
  const db = await getDb();
  const [seen] = await db.select({ id: schema.usage.id }).from(schema.usage).where(and(eq(schema.usage.userId, user.id), eq(schema.usage.kind, kind), eq(schema.usage.ref, ref), gte(schema.usage.createdAt, new Date(Date.now() - 7 * 864e5)))).limit(1);
  return !!seen;
}
