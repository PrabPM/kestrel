import { createHmac, timingSafeEqual } from "node:crypto";
import { eq } from "drizzle-orm";
import type { User } from "./auth";
import { getDb, schema } from "./db";
import { PRICING } from "./plans";

/**
 * Stripe: Checkout to pay, the customer portal to manage or cancel, a webhook to keep the plan right.
 * A week pass is a one-time payment that gives Pro for seven days; monthly and quarterly are subscriptions.
 *   STRIPE_SECRET_KEY, STRIPE_WEBHOOK_SECRET, STRIPE_PRICE_WEEK, STRIPE_PRICE_MONTH, STRIPE_PRICE_QUARTER
 * Talks to Stripe's REST API directly (form-encoded), so there is nothing to install.
 */
export type PriceId = (typeof PRICING)[number]["id"];
const PRICE_ENV: Record<PriceId, string> = { week: "STRIPE_PRICE_WEEK", month: "STRIPE_PRICE_MONTH", quarter: "STRIPE_PRICE_QUARTER" };
export const billingReady = () => !!process.env.STRIPE_SECRET_KEY && PRICING.every((p) => !!process.env[PRICE_ENV[p.id]]);

/** The plan in force now: Pro ends when a week pass runs out or a subscription lapses. */
export function effectivePlan(u: Pick<User, "plan" | "planUntil">, now = new Date()): "free" | "pro" {
  return u.plan === "pro" && (!u.planUntil || u.planUntil > now) ? "pro" : "free";
}

type Fetch = typeof fetch;
function form(o: Record<string, string | number | undefined>): string {
  return Object.entries(o).filter(([, v]) => v !== undefined && v !== "").map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(String(v))}`).join("&");
}
async function stripe<T>(path: string, body: Record<string, string | number | undefined>, f: Fetch = fetch): Promise<T> {
  const r = await f(`https://api.stripe.com/v1/${path}`, { method: "POST", headers: { authorization: `Bearer ${process.env.STRIPE_SECRET_KEY}`, "content-type": "application/x-www-form-urlencoded" }, body: form(body) });
  const j = (await r.json()) as T & { error?: { message?: string } };
  if (!r.ok) throw new Error(`Stripe: ${j.error?.message ?? r.status}`);
  return j;
}

export async function checkoutUrl(user: User, price: PriceId, base: string, f?: Fetch): Promise<string> {
  const priceId = process.env[PRICE_ENV[price]];
  if (!process.env.STRIPE_SECRET_KEY || !priceId) throw new Error("Billing is not set up on this server");
  const s = await stripe<{ url: string }>("checkout/sessions", {
    mode: price === "week" ? "payment" : "subscription",
    "line_items[0][price]": priceId, "line_items[0][quantity]": 1,
    ...(user.stripeCustomerId ? { customer: user.stripeCustomerId } : { customer_email: user.email, ...(price === "week" ? { customer_creation: "always" } : {}) }),
    client_reference_id: user.id, "metadata[userId]": user.id, "metadata[price]": price,
    ...(price !== "week" ? { "subscription_data[metadata][userId]": user.id } : {}),
    success_url: `${base}/app/billing?paid=1`, cancel_url: `${base}/app/billing`, allow_promotion_codes: "true",
  }, f);
  return s.url;
}

export async function portalUrl(user: User, base: string, f?: Fetch): Promise<string> {
  if (!user.stripeCustomerId) throw new Error("No billing account yet");
  return (await stripe<{ url: string }>("billing_portal/sessions", { customer: user.stripeCustomerId, return_url: `${base}/app/billing` }, f)).url;
}

/** Stripe's signature over the raw body ("Stripe-Signature: t=…,v1=…"), within five minutes. */
export function verifySignature(raw: string, header: string, secret: string, now = Date.now()): boolean {
  const parts = Object.fromEntries(header.split(",").map((p) => p.split("=") as [string, string]));
  const t = Number(parts.t);
  if (!t || Math.abs(now / 1000 - t) > 300 || !secret) return false;
  const want = createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex");
  return header.split(",").filter((p) => p.startsWith("v1=")).some((p) => { const got = p.slice(3); return got.length === want.length && timingSafeEqual(Buffer.from(got), Buffer.from(want)); });
}

interface StripeEvent { type: string; data: { object: Record<string, unknown> } }

/** Keeps the account's plan in line with what Stripe says. Returns what changed, for the log. */
export async function applyEvent(e: StripeEvent, now = new Date()): Promise<string> {
  const db = await getDb();
  const o = e.data.object;
  const byCustomer = async (c: unknown) => (typeof c === "string" ? (await db.select().from(schema.users).where(eq(schema.users.stripeCustomerId, c)).limit(1))[0] : undefined);
  if (e.type === "checkout.session.completed") {
    const userId = String(o.client_reference_id ?? (o.metadata as Record<string, string> | undefined)?.userId ?? "");
    const [u] = await db.select().from(schema.users).where(eq(schema.users.id, userId)).limit(1);
    if (!u) return "no such user";
    const week = o.mode === "payment";
    // A week pass adds seven days to whatever Pro time is left; a subscription runs until Stripe says otherwise.
    const from = u.planUntil && u.planUntil > now ? u.planUntil : now;
    await db.update(schema.users).set({ plan: "pro", stripeCustomerId: typeof o.customer === "string" ? o.customer : u.stripeCustomerId, planUntil: week ? new Date(from.getTime() + 7 * 864e5) : null }).where(eq(schema.users.id, u.id));
    return week ? "week pass" : "subscribed";
  }
  if (e.type === "customer.subscription.updated" || e.type === "customer.subscription.created") {
    const u = await byCustomer(o.customer);
    if (!u) return "no such customer";
    const live = o.status === "active" || o.status === "trialing";
    const end = Number(o.current_period_end ?? (o.items as { data?: Array<{ current_period_end?: number }> } | undefined)?.data?.[0]?.current_period_end ?? 0);
    // Cancelled at period end: Pro until then. Past due or unpaid: back to free now.
    await db.update(schema.users).set(live ? { plan: "pro", planUntil: o.cancel_at_period_end && end ? new Date(end * 1000) : null } : { plan: "free", planUntil: now }).where(eq(schema.users.id, u.id));
    return live ? "subscription active" : `subscription ${String(o.status)}`;
  }
  if (e.type === "customer.subscription.deleted") {
    const u = await byCustomer(o.customer);
    if (!u) return "no such customer";
    // A week pass bought before still counts.
    await db.update(schema.users).set({ plan: u.planUntil && u.planUntil > now ? "pro" : "free", planUntil: u.planUntil && u.planUntil > now ? u.planUntil : now }).where(eq(schema.users.id, u.id));
    return "subscription ended";
  }
  return "ignored";
}
