import { beforeAll, describe, expect, it } from "vitest";
import { ProfileSchema, emptyProfile, type AgentField } from "@kestrel/shared";

process.env.KESTREL_PGLITE = "memory://";
process.env.KESTREL_SCHEDULER = "off";

const { getDb, schema } = await import("@/lib/db");
const { autopilotSettings } = await import("@/lib/db/schema");
const { agentStep, recordFor } = await import("@/lib/agent/harness");
const { mockModel } = await import("@/lib/agent/mock");

/** The owner's statement of 8 Nov 2026, "only know english, hindi", as the stand-in model answers language questions with it. */
async function makeUser(email: string, languages: string[]) {
  const db = await getDb();
  const base = emptyProfile();
  const profile = ProfileSchema.parse({ ...base, basics: { ...base.basics, firstName: "Maya", lastName: "Raman", email, country: "United States" }, extras: { ...base.extras, languages } });
  const [u] = await db.insert(schema.users).values({ email, passwordHash: "x", profile, families: [], onboarded: true, autopilot: autopilotSettings(undefined), resumeText: "" }).returning();
  return { ...u, profile: ProfileSchema.parse(u.profile), autopilot: autopilotSettings(u.autopilot) };
}
let owner: Awaited<ReturnType<typeof makeUser>>;
let none: Awaited<ReturnType<typeof makeUser>>;
beforeAll(async () => { owner = await makeUser("langs-owner@example.com", ["English", "Hindi"]); none = await makeUser("langs-none@example.com", []); });

async function step(fields: AgentField[], who = owner) {
  const record = await recordFor(who.id, who.profile);
  const out = await agentStep(who, { job: { title: "PM", company: "Baldwin" }, observation: { url: "https://example.test/apply", step: "Application Questions", fields } }, { provider: mockModel(), preset: "mock", record });
  return Object.fromEntries(out.actions.map((a) => [a.uid, a]));
}
const open = (uid: string, label: string, kind: AgentField["kind"], options?: string[]): AgentField => ({ uid, label, kind, required: true, status: "unanswered", options });

describe("languages, from the record", () => {
  it("answers the language questions the runs stopped on", async () => {
    const a = await step([
      open("other", "Do you speak any other languages besides English?", "radio", ["Yes", "No"]),
      open("l1", "Language 1", "select", ["English", "Hindi", "Spanish"]),
      open("l2", "Language 2", "select", ["English", "Hindi", "Spanish"]),
      open("which", "Which languages do you speak fluently?", "textarea"),
      open("es", "Do you speak Spanish?", "radio", ["Yes", "No"]),
    ]);
    expect(a.other).toMatchObject({ tool: "fill", value: "Yes" });
    expect(a.l1).toMatchObject({ tool: "fill", value: "English" });
    expect(a.l2).toMatchObject({ tool: "fill", value: "Hindi" });
    expect(a.which).toMatchObject({ tool: "fill", value: "English, Hindi" });
    expect(a.es).toMatchObject({ tool: "fill", value: "No" });
  });

  it("leaves how well to the candidate", async () => {
    const a = await step([open("lvl", "Indicate your proficiency of the English language:", "select", ["Native", "Fluent", "Intermediate", "Basic"])]);
    expect(a.lvl).toMatchObject({ tool: "leave", reason: expect.stringMatching(/English, Hindi.*not how well/) });
  });

  it("answers none of them for a candidate whose record lists no languages", async () => {
    const a = await step([open("other", "Do you speak any other languages besides English?", "radio", ["Yes", "No"])], none);
    expect(a.other).toMatchObject({ tool: "leave" });
  });
});
