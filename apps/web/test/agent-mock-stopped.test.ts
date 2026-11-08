import { beforeAll, describe, expect, it } from "vitest";
import { ProfileSchema, emptyProfile, type AgentField } from "@kestrel/shared";

process.env.KESTREL_PGLITE = "memory://";
process.env.KESTREL_SCHEDULER = "off";

const { getDb, schema } = await import("@/lib/db");
const { autopilotSettings } = await import("@/lib/db/schema");
const { agentStep, recordFor } = await import("@/lib/agent/harness");
const { mockModel } = await import("@/lib/agent/mock");

/** A made-up candidate in Atlanta who would relocate, with a pay range and a how-heard source on record. */
let user: Awaited<ReturnType<typeof makeUser>>;
async function makeUser(email: string, relocate: "yes" | "no") {
  const db = await getDb();
  const base = emptyProfile();
  const profile = ProfileSchema.parse({
    ...base,
    basics: { ...base.basics, firstName: "Maya", lastName: "Raman", email, city: "Atlanta", region: "Georgia", country: "United States" },
    experience: [{ company: "Acme Payments", title: "Senior Product Manager", startDate: "2022-01", current: true, bullets: ["Owned pricing for 2M merchants"] }],
    extras: { ...base.extras, howHeard: "LinkedIn", salaryMin: 150000, salaryMax: 200000, willingToRelocate: relocate },
  });
  const [u] = await db.insert(schema.users).values({ email, passwordHash: "x", profile, families: [], onboarded: true, autopilot: autopilotSettings(undefined), resumeText: "" }).returning();
  return { ...u, profile: ProfileSchema.parse(u.profile), autopilot: autopilotSettings(u.autopilot) };
}
beforeAll(async () => {
  user = await makeUser("stopped-owner@example.com", "yes");
  // The owner's own rule: nothing is left to them that the record can settle.
  process.env.KESTREL_OWNER_EMAIL = "stopped-owner@example.com";
});

async function step(fields: AgentField[], job: { title?: string; company?: string; description?: string } = {}, who = user) {
  const record = await recordFor(who.id, who.profile);
  const out = await agentStep(who, { job, observation: { url: "https://example.test/apply", step: "Application Questions", fields } }, { provider: mockModel(), preset: "mock", record });
  return Object.fromEntries(out.actions.map((a) => [a.uid, a]));
}

describe("the stand-in model on the runs that stopped on 8 Nov 2026", () => {
  const JOB_LOCATION = ["Able to work at job location", "Able to relocate to job location", "Unable to work or relocate to job location (remote work required)"];

  it("answers InterSystems' Job Location from the record: relocating to Boston, for a candidate in Atlanta who would", async () => {
    const by = await step([{ uid: "loc", label: "Job Location", kind: "combobox", required: true, status: "unanswered", options: JOB_LOCATION }], { title: "Senior Product Manager, Public Sector", company: "InterSystems", description: "Headquartered in Boston, Massachusetts." });
    expect(by.loc).toMatchObject({ tool: "fill", value: "Able to relocate to job location" });
  });

  it("does not say a candidate would relocate when the record says they would not", async () => {
    const stays = await makeUser("stopped-stays@example.com", "no");
    const by = await step([{ uid: "loc", label: "Job Location", kind: "combobox", required: true, status: "unanswered", options: JOB_LOCATION }], { company: "InterSystems", description: "Headquartered in Boston, Massachusetts." }, stays);
    expect(by.loc?.tool).not.toBe("fill");
  });

  it("gives the yearly amount under NCR's 'Annual Gross Salary' period", async () => {
    const by = await step([
      { uid: "period", label: "What is your Desired Annual Gross /Monthly Gross Salary?", kind: "listbox_button", required: true, status: "filled", value: "Annual Gross Salary" },
      { uid: "amt", label: "Please include the amount.", kind: "text", required: true, status: "unanswered" },
    ], { company: "NCR" });
    expect(by.amt).toMatchObject({ tool: "fill", value: "150000" });
  });

  it("leaves the candidate's own questions with a reason they can act on", async () => {
    const by = await step([
      { uid: "csi", label: "If you worked in the last 6 months for an organization who is a customer of CSI, you may need to obtain a waiver from your bank President, C-Suite Executive, or HR leadership if selected to interview", kind: "listbox_button", required: true, status: "unanswered", options: ["Yes", "No"] },
      { uid: "ada", label: "Are you able to perform the essential functions of the job for which you are applying with or without reasonable accommodation?", kind: "listbox_button", required: true, status: "unanswered", options: ["Yes", "No"] },
      { uid: "lang", label: "Language 1", kind: "listbox_button", required: true, status: "unanswered", options: ["Afrikaans", "Arabic", "English"] },
      { uid: "heard", label: "How Did You Hear About Us?", kind: "multiselect", required: true, status: "unanswered", options: ["Advertising", "Recruiter"] },
    ], { company: "Csiweb" });
    expect(by.csi).toMatchObject({ tool: "leave" });
    expect((by.csi as { reason: string }).reason).toMatch(/customer or client of Csiweb/);
    expect(by.ada).toMatchObject({ tool: "leave" });
    expect((by.ada as { reason: string }).reason).toMatch(/essential functions/);
    expect(by.lang).toMatchObject({ tool: "leave" });
    expect((by.lang as { reason: string }).reason).toMatch(/no languages/);
    expect(by.heard).toMatchObject({ tool: "leave" });
    expect((by.heard as { reason: string }).reason).toMatch(/LinkedIn/);
  });

  it("does not take those reasons for ordinary questions", async () => {
    const by = await step([{ uid: "skill", label: "Have you worked with enterprise customers?", kind: "radio", required: true, status: "unanswered", options: ["Yes", "No"] }], { company: "Acme" });
    expect((by.skill as { reason?: string } | undefined)?.reason ?? "").not.toMatch(/customer or client/);
  });
});
