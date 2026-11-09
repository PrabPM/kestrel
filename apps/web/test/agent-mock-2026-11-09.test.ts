import { beforeAll, describe, expect, it } from "vitest";
import { ProfileSchema, emptyProfile, type AgentField } from "@kestrel/shared";

process.env.KESTREL_PGLITE = "memory://";
process.env.KESTREL_SCHEDULER = "off";

const { getDb, schema } = await import("@/lib/db");
const { autopilotSettings } = await import("@/lib/db/schema");
const { agentStep, recordFor } = await import("@/lib/agent/harness");
const { mockModel } = await import("@/lib/agent/mock");
const { mockDraft } = await import("@/lib/llm/mock");

/** A made-up candidate shaped like the owner's record: at Acme Health now, Acme Payments before. */
async function makeUser(email: string) {
  const db = await getDb();
  const base = emptyProfile();
  const profile = ProfileSchema.parse({
    ...base,
    basics: { ...base.basics, firstName: "Maya", lastName: "Raman", email, city: "Atlanta", region: "Georgia", country: "United States" },
    experience: [
      { company: "Acme Health", title: "Senior Product Manager", startDate: "2026-08", current: true, bullets: ["Own the data products and onboarding for 2M members"] },
      { company: "Acme Payments", title: "Product Manager", startDate: "2022-04", endDate: "2025-12", bullets: ["Built merchant dashboards used by 30M merchants"] },
    ],
    education: [{ school: "Georgia Institute of Technology", degree: "Master of Science", field: "Computer Science", startDate: "2025-01", endDate: "2026-05" }],
    skills: ["Product management", "Payments", "SQL"],
    extras: { ...base.extras, yearsExperience: 5 },
  });
  const [u] = await db.insert(schema.users).values({ email, passwordHash: "x", profile, families: [], onboarded: true, autopilot: autopilotSettings(undefined), resumeText: "" }).returning();
  return { ...u, profile: ProfileSchema.parse(u.profile), autopilot: autopilotSettings(u.autopilot) };
}
let user: Awaited<ReturnType<typeof makeUser>>;
beforeAll(async () => { user = await makeUser("nov9-owner@example.com"); process.env.KESTREL_OWNER_EMAIL = "nov9-owner@example.com"; });

async function step(fields: AgentField[], company: string) {
  const record = await recordFor(user.id, user.profile);
  const out = await agentStep(user, { job: { title: "Product Manager", company }, observation: { url: "https://example.test/apply", step: "Application Questions", fields } }, { provider: mockModel(), preset: "mock", record });
  return Object.fromEntries(out.actions.map((a) => [a.uid, a])) as Record<string, { tool: string; value?: string }>;
}
const yn = (uid: string, label: string): AgentField => ({ uid, label, kind: "listbox_button", required: true, status: "unanswered", options: ["Yes", "No"] });

describe("are you currently one of our employees (UMB, Ryder, 9 Nov 2026)", () => {
  it("is No when the work history does not name the employer", async () => {
    expect((await step([yn("umb", "Are you currently an active UMB employee?")], "UMB")).umb).toMatchObject({ tool: "fill", value: "No" });
    expect((await step([yn("ryder", "Are you currently a Ryder employee?")], "Ryder")).ryder).toMatchObject({ tool: "fill", value: "No" });
    // Another employer's name on this employer's form is not read off the history.
    expect((await step([yn("ryder", "Are you currently a Ryder employee?")], "UMB")).ryder?.value).not.toBe("No");
  });

  it("never reads a visa, government or employment type as an employer (review, 9 Nov 2026)", async () => {
    const labels = ["Are you currently an H-1B employee?", "Are you currently an OPT employee?", "Are you currently a Federal employee?", "Are you currently an active Federal employee?", "Are you currently a W2 employee?", "Are you currently a Full-Time employee?", "Are you currently an Equal Opportunity employee?"];
    const by = await step(labels.map((l, i) => yn(`q${i}`, l)), "UMB");
    for (let i = 0; i < labels.length; i++) expect(by[`q${i}`]?.value, labels[i]).not.toBe("No");
  });

  it("is never answered No for the employer the candidate works at", async () => {
    const by = await step([yn("acme", "Are you currently an active Acme Health employee?")], "Acme Health");
    expect(by.acme?.value).not.toBe("No");
  });
});

describe("the built-in drafter (Availity, RevenueCat, 9 Nov 2026)", () => {
  it("drafts an overview of interest and experience from the record", () => {
    const [d] = mockDraft([{ id: "q", label: "Please provide a brief overview of your interest and relevant experience as it relates to the role.", kind: "text" }], { profile: user.profile, job: { title: "Product Manager", company: "Availity" } });
    expect(d.grounded).toBe(true);
    expect(d.answer).toMatch(/Acme Health/);
  });

  it("does not write the motivation paragraph into an interest in something else", () => {
    for (const label of ["What is your interest in contract-to-hire or part-time work?", "If you are not selected for this role, please describe your interest in other open positions at Acme.", "Tell us about your interest and experience with Salesforce administration."]) {
      const [d] = mockDraft([{ id: "q", label, kind: "text" }], { profile: user.profile, job: { title: "Product Manager", company: "Acme" } });
      expect(d.grounded, label).toBe(false);
    }
  });

  it("does not answer office or yes/no questions about where they work with their address", () => {
    for (const label of ["Do you plan to work from our Boston office at least 3 days per week?", "Do you expect to work from home full time?", "Which of our hubs (New York, Austin, Denver) do you plan to work from?"]) {
      const [d] = mockDraft([{ id: "q", label, kind: "text" }], { profile: user.profile, job: {} });
      expect(d.answer, label).not.toBe("Atlanta, Georgia, United States");
    }
  });

  it("answers where the candidate will work from with their location", () => {
    const [d] = mockDraft([{ id: "q", label: "What location do you plan to work from?", kind: "text" }], { profile: user.profile, job: {} });
    expect(d.answer).toBe("Atlanta, Georgia, United States");
  });
});
