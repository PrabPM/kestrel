import { createHmac } from "node:crypto";
import { beforeAll, describe, expect, it } from "vitest";
import { emptyProfile } from "@kestrel/shared";

process.env.KESTREL_PGLITE = "memory://";
process.env.KESTREL_SCHEDULER = "off";
process.env.STRIPE_SECRET_KEY = "sk_test_x";
process.env.STRIPE_PRICE_WEEK = "price_week";
process.env.STRIPE_PRICE_MONTH = "price_month";
process.env.STRIPE_PRICE_QUARTER = "price_quarter";

const { getDb, schema } = await import("@/lib/db");
const { eq } = await import("drizzle-orm");
const { autopilotSettings } = await import("@/lib/db/schema");
const sec = await import("@/lib/security");
const { outbox } = await import("@/lib/mailer");
const bill = await import("@/lib/billing");
const { remaining, spend, counted } = await import("@/lib/plans");

let user: typeof schema.users.$inferSelect;
beforeAll(async () => {
  const db = await getDb();
  [user] = await db.insert(schema.users).values({ email: "h@example.com", passwordHash: "x", profile: emptyProfile(), families: [], autopilot: autopilotSettings(undefined) }).returning();
});
const fresh = async () => (await (await getDb()).select().from(schema.users).where(eq(schema.users.id, user.id)))[0];

describe("account security", () => {
  it("an emailed link works once, for its purpose only", async () => {
    await sec.sendVerification(user);
    const link = outbox().at(-1)!;
    expect(link.to).toBe("h@example.com");
    const token = /token=([\w-]+)/.exec(link.text)![1];
    expect(await sec.redeem(token, "reset")).toBeNull();
    expect(await sec.redeem(token, "verify")).toBe(user.id);
    expect(await sec.redeem(token, "verify")).toBeNull();
  });
  it("a newer link replaces an older one; an expired one fails", async () => {
    const a = await sec.issueToken(user.id, "reset");
    const b = await sec.issueToken(user.id, "reset");
    expect(await sec.redeem(a, "reset")).toBeNull();
    const db = await getDb();
    await db.update(schema.authTokens).set({ expiresAt: new Date(Date.now() - 1000) }).where(eq(schema.authTokens.userId, user.id));
    expect(await sec.redeem(b, "reset")).toBeNull();
  });
  it("counts failures per key within a window", async () => {
    for (let i = 0; i < 3; i++) await sec.attempt("login:x@example.com");
    expect(await sec.limited("login:x@example.com", 3, 60_000)).toBe(true);
    expect(await sec.limited("login:x@example.com", 4, 60_000)).toBe(false);
    await sec.forgetAttempts("login:x@example.com");
    expect(await sec.limited("login:x@example.com", 1, 60_000)).toBe(false);
  });
});

describe("billing", () => {
  const sign = (raw: string, secret: string, t = Math.floor(Date.now() / 1000)) => `t=${t},v1=${createHmac("sha256", secret).update(`${t}.${raw}`).digest("hex")}`;
  it("accepts only Stripe's signature, and only recent ones", () => {
    const raw = JSON.stringify({ type: "x" });
    expect(bill.verifySignature(raw, sign(raw, "whsec"), "whsec")).toBe(true);
    expect(bill.verifySignature(raw, sign(raw, "other"), "whsec")).toBe(false);
    expect(bill.verifySignature(`${raw} `, sign(raw, "whsec"), "whsec")).toBe(false);
    expect(bill.verifySignature(raw, sign(raw, "whsec", Math.floor(Date.now() / 1000) - 3600), "whsec")).toBe(false);
  });

  it("sends a subscription checkout for the account, with its id to come back with", async () => {
    let body = "";
    const f = (async (_u: string, init: RequestInit) => { body = String(init.body); return Response.json({ url: "https://checkout.stripe.com/c/1" }); }) as unknown as typeof fetch;
    expect(await bill.checkoutUrl({ ...(await fresh()) }, "month", "https://kestrel.app", f)).toBe("https://checkout.stripe.com/c/1");
    const p = new URLSearchParams(body);
    expect([p.get("mode"), p.get("line_items[0][price]"), p.get("client_reference_id"), p.get("customer_email"), p.get("success_url")]).toEqual(["subscription", "price_month", user.id, "h@example.com", "https://kestrel.app/app/billing?paid=1"]);
    await bill.checkoutUrl({ ...(await fresh()) }, "week", "https://kestrel.app", f);
    expect(new URLSearchParams(body).get("mode")).toBe("payment");
  });

  it("a week pass gives seven days of Pro, and a second one adds seven more", async () => {
    const now = new Date("2026-10-25T00:00:00Z");
    await bill.applyEvent({ type: "checkout.session.completed", data: { object: { mode: "payment", client_reference_id: user.id, customer: "cus_1" } } }, now);
    let u = await fresh();
    expect([u.plan, u.stripeCustomerId, u.planUntil?.toISOString()]).toEqual(["pro", "cus_1", "2026-11-01T00:00:00.000Z"]);
    await bill.applyEvent({ type: "checkout.session.completed", data: { object: { mode: "payment", client_reference_id: user.id, customer: "cus_1" } } }, now);
    u = await fresh();
    expect(u.planUntil?.toISOString()).toBe("2026-11-08T00:00:00.000Z");
    expect(bill.effectivePlan(u, new Date("2026-11-07T00:00:00Z"))).toBe("pro");
    expect(bill.effectivePlan(u, new Date("2026-11-09T00:00:00Z"))).toBe("free");
  });

  it("follows a subscription: active, cancelled at period end, ended; unpaid drops to free", async () => {
    const now = new Date("2026-12-01T00:00:00Z");
    await bill.applyEvent({ type: "checkout.session.completed", data: { object: { mode: "subscription", client_reference_id: user.id, customer: "cus_1" } } }, now);
    expect((await fresh()).planUntil).toBeNull();
    await bill.applyEvent({ type: "customer.subscription.updated", data: { object: { customer: "cus_1", status: "active", cancel_at_period_end: true, current_period_end: Date.parse("2026-12-31T00:00:00Z") / 1000 } } }, now);
    let u = await fresh();
    expect([u.plan, u.planUntil?.toISOString()]).toEqual(["pro", "2026-12-31T00:00:00.000Z"]);
    await bill.applyEvent({ type: "customer.subscription.updated", data: { object: { customer: "cus_1", status: "past_due" } } }, now);
    expect(bill.effectivePlan(await fresh(), now)).toBe("free");
    await bill.applyEvent({ type: "customer.subscription.deleted", data: { object: { customer: "cus_1" } } }, now);
    u = await fresh();
    expect(u.plan).toBe("free");
  });

  it("every page of one application counts once against the agent allowance", async () => {
    const u = { ...(await fresh()), plan: "free" as const, planUntil: null };
    const before = (await remaining(u, "agent"))!;
    await spend(u, "agent", 1, "run:abc");
    await spend(u, "agent", 1, "run:abc");
    expect(await counted(u, "agent", "run:abc")).toBe(true);
    expect(await remaining(u, "agent")).toBe(before - 1);
    await spend(u, "agent", 1, "run:def");
    expect(await remaining(u, "agent")).toBe(before - 2);
    await (await getDb()).delete(schema.usage).where(eq(schema.usage.userId, user.id));
  });

  it("the free plan's weekly allowance covers the agent and AI ratings", async () => {
    expect(await remaining({ ...(await fresh()), plan: "free" }, "agent")).toBe(5);
    expect(await remaining({ ...(await fresh()), plan: "pro", planUntil: null }, "agent")).toBeNull();
    // The operator's account, on the operator's keys, is never metered.
    process.env.KESTREL_OWNER_EMAIL = "h@example.com";
    expect(await remaining({ ...(await fresh()), plan: "free" }, "agent")).toBeNull();
    expect(await remaining({ ...(await fresh()), plan: "free" }, "rate")).toBeNull();
    delete process.env.KESTREL_OWNER_EMAIL;
  });
});
