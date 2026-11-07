import { beforeAll, describe, expect, it } from "vitest";
import { emptyProfile } from "@kestrel/shared";

process.env.KESTREL_PGLITE = "memory://";
process.env.KESTREL_SCHEDULER = "off";
process.env.KESTREL_INBOUND_DOMAIN = "in.kestrel.test";
process.env.KESTREL_INBOUND_SECRET = "s3cret";

const { getDb, schema } = await import("@/lib/db");
const { eq } = await import("drizzle-orm");
const { autopilotSettings } = await import("@/lib/db/schema");
const o = await import("@/lib/outcomes");
const { POST: inbound } = await import("@/app/api/inbound/email/route");

let userId = "";
const ids: Record<string, string> = {};
beforeAll(async () => {
  const db = await getDb();
  const [u] = await db.insert(schema.users).values({ email: "o@example.com", passwordHash: "x", profile: emptyProfile(), families: [], autopilot: autopilotSettings(undefined) }).returning();
  userId = u.id;
  const old = new Date("2026-10-01T00:00:00Z");
  const apps = await db.insert(schema.applications).values([
    { userId, jobId: "gh:stripe:1", url: "https://boards.greenhouse.io/stripe/jobs/1", title: "Senior Product Manager, Payments", company: "Stripe", status: "applied", via: "autopilot", appliedAt: old, updatedAt: old },
    { userId, jobId: "lv:plaid:1", url: "https://jobs.lever.co/plaid/1", title: "Product Manager", company: "Plaid", status: "applied", via: "extension", appliedAt: old, updatedAt: old },
    { userId, jobId: "gh:ramp:1", url: "https://boards.greenhouse.io/ramp/jobs/1", title: "PM", company: "Ramp", status: "interviewing", via: "autopilot", appliedAt: old, updatedAt: new Date("2026-10-20T00:00:00Z") },
  ]).returning();
  for (const a of apps) ids[a.company] = a.id;
  const [run] = await db.insert(schema.autopilotRuns).values({ userId, jobId: "wd:nvidia:1", url: "https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/job/1", title: "Product Manager, AI", company: "NVIDIA", state: "needs_you", stop: "no_confirmation", createdAt: old }).returning();
  ids.run = run.id;
});

const at = (d: string) => Date.parse(`${d}T12:00:00Z`);

describe("outcomes", () => {
  it("offers the applications and unconfirmed Autopilot runs to match against", async () => {
    const refs = await o.refsFor(userId);
    expect(refs.map((r) => r.company).sort()).toEqual(["NVIDIA", "Plaid", "Ramp", "Stripe"]);
    expect(refs.find((r) => r.company === "NVIDIA")!.id).toBe(`run:${ids.run}`);
  });

  it("moves each application along, once per email, and leaves a status the candidate set later alone", async () => {
    const r = await o.recordOutcomes(userId, "gmail", [
      { key: "a1", ref: ids.Stripe, kind: "interview", rule: "interview:invite", receivedAt: at("2026-10-10"), sender: "stripe.com" },
      { key: "a1", ref: ids.Stripe, kind: "interview", rule: "interview:invite", receivedAt: at("2026-10-10") },
      { key: "a2", ref: ids.Plaid, kind: "rejection", rule: "rejection:regret", receivedAt: at("2026-10-12") },
      { key: "a3", ref: ids.Ramp, kind: "rejection", rule: "rejection:regret", receivedAt: at("2026-10-12") },
      { key: "a4", ref: null, kind: "interview", rule: "interview:invite", receivedAt: at("2026-10-12"), sender: "recruiter@agency.com" },
    ]);
    expect(r).toEqual({ recorded: 4, updated: 2 });
    const db = await getDb();
    const status = async (id: string) => (await db.select().from(schema.applications).where(eq(schema.applications.id, id)))[0].status;
    expect(await status(ids.Stripe)).toBe("interviewing");
    expect(await status(ids.Plaid)).toBe("rejected");
    expect(await status(ids.Ramp)).toBe("interviewing"); // set by hand on Oct 20, after the Oct 12 email: the candidate's word stands
    const ev = await db.select().from(schema.outcomeEvents).where(eq(schema.outcomeEvents.key, "a4"));
    expect(ev[0].sender).toBe("recruiter@agency.com"); // the route trims Gmail senders to a domain; this function keeps what it is given
  });

  it("an employer's email about an unconfirmed run means it went through", async () => {
    await o.recordOutcomes(userId, "gmail", [{ key: "r1", ref: `run:${ids.run}`, kind: "received", rule: "received:thanks", receivedAt: at("2026-10-02") }]);
    const db = await getDb();
    const [run] = await db.select().from(schema.autopilotRuns).where(eq(schema.autopilotRuns.id, ids.run));
    expect([run.state, run.reason]).toEqual(["submitted", "Confirmed by the employer's email"]);
    const [app] = await db.select().from(schema.applications).where(eq(schema.applications.jobId, "wd:nvidia:1"));
    expect(app.status).toBe("applied");
  });

  it("an offer is not undone by a confirmation, an interview never downgrades an offer", () => {
    expect(o.statusAfter("received", "offer")).toBe("offer");
    expect(o.statusAfter("interview", "offer")).toBe("offer");
    expect(o.statusAfter("received", "saved")).toBe("applied");
  });

  it("counts the interview rate, overall and by how the application was sent", async () => {
    const s = await o.outcomeStats(userId);
    expect(s.applied).toBe(4);
    expect(s.interviews).toBe(2);
    expect(s.interviewRate).toBeCloseTo(0.5);
    expect(s.rejections).toBe(1);
    expect(s.medianDaysToReply).toBe(11.5);
    expect(s.byVia.find((v) => v.via === "autopilot")).toMatchObject({ applied: 3, interviews: 2 });
    expect(s.byVia.find((v) => v.via === "extension")).toMatchObject({ applied: 1, interviews: 0 });
  });
});

describe("forwarded mail", () => {
  const post = (body: unknown, key = "s3cret", form = false) => inbound(new Request(`http://x/api/inbound/email?key=${key}`, form
    ? { method: "POST", body: Object.entries(body as Record<string, string>).reduce((f, [k, v]) => (f.append(k, v), f), new FormData()) }
    : { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify(body) }));

  it("refuses a webhook without the secret", async () => {
    expect((await post({}, "wrong")).status).toBe(401);
  });

  it("files a Postmark message under the right account, classifies and matches it", async () => {
    const box = (await o.inboxFor(userId, true))!;
    expect(box.address).toBe(`${box.token}@in.kestrel.test`);
    const r = await (await post({ From: "Plaid Recruiting <jobs@plaid.com>", To: box.address, Subject: "Next steps with Plaid", TextBody: "We'd love to invite you to an interview for the Product Manager role. Pick a time: https://calendly.com/plaid/30", MessageID: "pm-1", Date: "Tue, 20 Oct 2026 10:00:00 +0000" })).json();
    expect(r).toEqual({ ok: true, delivered: true, kind: "interview", matched: true });
    const db = await getDb();
    const [app] = await db.select().from(schema.applications).where(eq(schema.applications.id, ids.Plaid));
    expect(app.status).toBe("interviewing"); // the later interview outranks the earlier rejection
  });

  it("takes Mailgun's form fields, and keeps codes for the extension to find", async () => {
    const box = (await o.inboxFor(userId))!;
    const r = await (await post({ sender: "no-reply@oracle.com", recipient: box.address!, subject: "Verify your email", "body-plain": "Your code is 482913" }, "s3cret", true)).json();
    expect(r.delivered).toBe(true);
    const mail = await o.inboundSince(userId, Date.now() - 60_000);
    expect(mail.some((m) => m.text.includes("482913"))).toBe(true);
  });

  it("finds Gmail's forwarding confirmation for the candidate", async () => {
    const box = (await o.inboxFor(userId))!;
    await post({ From: "forwarding-noreply@google.com", To: box.address, Subject: "(#123456789) Gmail Forwarding Confirmation - Receive Mail from o@example.com", TextBody: "Confirmation code: 123456789\nTo allow ... click: https://mail-settings.google.com/mail/vf-abc123" });
    expect(await o.forwardingConfirmation(userId)).toMatchObject({ code: "123456789", link: "https://mail-settings.google.com/mail/vf-abc123" });
  });

  it("drops mail for an address nobody has", async () => {
    expect(await (await post({ From: "a@b.c", To: "nobody@in.kestrel.test", Subject: "Hi", TextBody: "Unfortunately we will not be moving forward" })).json()).toMatchObject({ delivered: false });
  });
});
