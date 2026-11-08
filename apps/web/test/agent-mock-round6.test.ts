import { beforeAll, describe, expect, it } from "vitest";
import { ProfileSchema, emptyProfile, type AgentField } from "@kestrel/shared";

process.env.KESTREL_PGLITE = "memory://";
process.env.KESTREL_SCHEDULER = "off";

const { getDb, schema } = await import("@/lib/db");
const { autopilotSettings } = await import("@/lib/db/schema");
const { agentStep, recordFor } = await import("@/lib/agent/harness");
const { mockModel } = await import("@/lib/agent/mock");
const { yearsSubject } = await import("@/lib/llm/mock");

/** A made-up candidate in Atlanta, paid in US dollars, with eight years of experience on record. */
let user: Awaited<ReturnType<typeof makeUser>>;
async function makeUser(email: string) {
  const db = await getDb();
  const base = emptyProfile();
  const profile = ProfileSchema.parse({
    ...base,
    basics: { ...base.basics, firstName: "Maya", lastName: "Raman", email, city: "Atlanta", region: "Georgia", country: "United States" },
    experience: [{ company: "Acme Payments", title: "Senior Product Manager", startDate: "2018-01", current: true, bullets: ["Owned pricing for 2M merchants"] }],
    extras: { ...base.extras, salaryMin: 150000, salaryMax: 200000, salaryCurrency: "USD", yearsExperience: 8 },
  });
  const [u] = await db.insert(schema.users).values({ email, passwordHash: "x", profile, families: [], onboarded: true, autopilot: autopilotSettings(undefined), resumeText: "" }).returning();
  return { ...u, profile: ProfileSchema.parse(u.profile), autopilot: autopilotSettings(u.autopilot) };
}
beforeAll(async () => { user = await makeUser("round6-owner@example.com"); });

async function step(fields: AgentField[], who = user) {
  const record = await recordFor(who.id, who.profile);
  const out = await agentStep(who, { job: { title: "Technical Product Owner", company: "NCR" }, observation: { url: "https://example.test/apply", step: "Application Questions", fields } }, { provider: mockModel(), preset: "mock", record });
  return Object.fromEntries(out.actions.map((a) => [a.uid, a]));
}

describe("the stand-in model on round 6's stops (8 Nov 2026)", () => {
  it("picks the currency the candidate's pay is in (NCR's “Salary Currency”)", async () => {
    const CURRENCIES = ["Czech Koruna (Kč)", "Euro (€)", "Pound Sterling (£)", "US Dollar (US$)", "Canadian Dollar (C$)", "Hong Kong Dollar (HK$)", "Indian Rupee (₹)"];
    const a = await step([{ uid: "cur", label: "Salary Currency", kind: "listbox_button", required: true, status: "unanswered", options: CURRENCIES }]);
    expect(a.cur).toMatchObject({ tool: "fill", value: "US Dollar (US$)" });
  });

  it("reads “the related field” as the candidate's own (BDX)", async () => {
    expect(yearsSubject("How many years of relevant experience do you have in the related field?")).toBe("");
    expect(yearsSubject("How many years of experience do you have with Kafka?")).toBe("kafka");
    const a = await step([{ uid: "yrs", label: "How many years of relevant experience do you have in the related field?", kind: "listbox_button", required: true, status: "unanswered", options: ["0-2 years", "3-5 years", "6-10 years", "10+ years"] }]);
    expect(a.yrs).toMatchObject({ tool: "fill", value: "6-10 years" });
  });
});
