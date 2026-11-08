import { beforeAll, describe, expect, it } from "vitest";
import { ProfileSchema, emptyProfile, normalizeQuestion, type AgentStepRequest } from "@kestrel/shared";

process.env.KESTREL_PGLITE = "memory://";
process.env.KESTREL_SCHEDULER = "off";

const { getDb, schema } = await import("@/lib/db");
const { autopilotSettings } = await import("@/lib/db/schema");
const { agentStep } = await import("@/lib/agent/harness");
const { mockModel } = await import("@/lib/agent/mock");

/**
 * Evercommerce (Workday, 8 Nov 2026): the page calls it "EverCommerce Solutions Inc.", its saved essays are under the queue's
 * "Evercommerce". The stand-in was told they were written for another employer, and left both questions.
 */
const SUCCESS = "What is your definition of success in this role?";
const essay = (company: string) => `Success at ${company} means billers touch each claim less, in automations they trust.`;

let user: Awaited<ReturnType<typeof makeUser>>;
async function makeUser() {
  const db = await getDb();
  const base = emptyProfile();
  const profile = ProfileSchema.parse({ ...base, basics: { ...base.basics, firstName: "Prabhjot Singh", lastName: "Ahluwalia", email: "owner@example.com" } });
  const [u] = await db.insert(schema.users).values({ email: "aliases@example.com", passwordHash: "x", profile, families: [], onboarded: true, autopilot: autopilotSettings(undefined) }).returning();
  return { ...u, profile: ProfileSchema.parse(u.profile), autopilot: autopilotSettings(u.autopilot) };
}
beforeAll(async () => { user = await makeUser(); });

const record = (company: string) => ({ profile: user.profile, docs: [], answers: [{ question: SUCCESS, normalized: normalizeQuestion(SUCCESS), answer: essay(company), company, source: "ai_accepted" }] });
const observation = (): AgentStepRequest["observation"] => ({
  url: "https://x.wd1.myworkdayjobs.com/apply", step: "Application Questions 1 of 2",
  fields: [{ uid: "q2", label: SUCCESS, kind: "textarea", required: true, status: "unanswered" }],
});
const run = (company: string, saved: string, aliases?: string[]) =>
  agentStep(user, { job: { title: "Product Manager: RCM", company, aliases }, observation: observation() }, { provider: mockModel(), preset: "mock", record: record(saved) });

describe("the agent's saved answers, under any name the employer goes by", () => {
  it("uses the essay saved under the queue's name when the page gives the legal one", async () => {
    const out = await run("EverCommerce Solutions Inc.", "Evercommerce");
    expect(out.actions).toEqual([expect.objectContaining({ uid: "q2", tool: "fill", value: essay("Evercommerce") })]);
  });

  it("uses one saved under a name only the queue knows, when told it", async () => {
    expect((await run("NCR Voyix Corporation", "NCR")).actions[0]).toMatchObject({ tool: "leave" });
    expect((await run("NCR Voyix Corporation", "NCR", ["NCR"])).actions[0]).toMatchObject({ tool: "fill", value: essay("NCR") });
  });

  it("still never hands one employer's essay to another", async () => {
    expect((await run("Acme Health Inc.", "Evercommerce", ["Acme"])).actions[0]).toMatchObject({ tool: "leave" });
  });
});
