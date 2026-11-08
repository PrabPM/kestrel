import { beforeAll, describe, expect, it } from "vitest";
import { ProfileSchema, emptyProfile, type AgentField } from "@kestrel/shared";

process.env.KESTREL_PGLITE = "memory://";
process.env.KESTREL_SCHEDULER = "off";

const { getDb, schema } = await import("@/lib/db");
const { autopilotSettings } = await import("@/lib/db/schema");
const { agentStep, recordFor } = await import("@/lib/agent/harness");
const { mockModel, holdsDegree, hasExperienceWith } = await import("@/lib/agent/mock");

/** A made-up candidate shaped like the owner's record: an M.S. in Computer Science, SQL analysis and dashboards in their work. */
async function makeUser(email: string, edit: (p: ReturnType<typeof emptyProfile>) => void = () => {}) {
  const db = await getDb();
  const base = emptyProfile();
  const profile = ProfileSchema.parse({
    ...base,
    basics: { ...base.basics, firstName: "Maya", lastName: "Raman", email, city: "Atlanta", region: "Georgia", country: "United States" },
    experience: [
      { company: "Acme Health", title: "Senior Product Manager", startDate: "2026-08", current: true, bullets: ["Work on data products and onboarding"] },
      { company: "Acme Payments", title: "Product Manager", startDate: "2022-04", endDate: "2025-12", bullets: ["Performed data analysis via SQL on a 30M base to correct 35K profiling issues", "Revamped MIS and the data warehouse"] },
    ],
    education: [
      { school: "Georgia Institute of Technology", degree: "Master of Science", field: "Computer Science (AI Specialization)", startDate: "2025-01", endDate: "2026-05" },
      { school: "Delhi Technological University", degree: "Bachelor of Technology", field: "Information Technology", startDate: "2015-08", endDate: "2019-05" },
    ],
    skills: ["Product management", "Merchant dashboards", "SQL", "Excel"],
    extras: { ...base.extras, yearsExperience: 5, noticePeriod: "2 weeks" },
    standing: { ...base.standing, previouslyEmployed: "no", governmentEmployee: "no" },
  });
  edit(profile);
  const [u] = await db.insert(schema.users).values({ email, passwordHash: "x", profile, families: [], onboarded: true, autopilot: autopilotSettings(undefined), resumeText: "" }).returning();
  return { ...u, profile: ProfileSchema.parse(u.profile), autopilot: autopilotSettings(u.autopilot) };
}
let user: Awaited<ReturnType<typeof makeUser>>;
beforeAll(async () => {
  user = await makeUser("wd-owner@example.com");
  process.env.KESTREL_OWNER_EMAIL = "wd-owner@example.com";
});

async function step(fields: AgentField[], job: { title?: string; company?: string; description?: string; url?: string } = {}, who = user) {
  const record = await recordFor(who.id, who.profile);
  const out = await agentStep(who, { job, observation: { url: job.url ?? "https://example.test/apply", step: "Application Questions", fields } }, { provider: mockModel(), preset: "mock", record });
  return Object.fromEntries(out.actions.map((a) => [a.uid, a])) as Record<string, { tool: string; value?: string; reason?: string }>;
}
const yn = (uid: string, label: string, options = ["Yes", "No"]): AgentField => ({ uid, label, kind: "listbox_button", required: true, status: "unanswered", options });

describe("Boeing's degree and experience questions", () => {
  const DEGREE = "Do you have a Bachelor’s of Science degree or higher from an accredited course of study in data science, machine learning, applied statistics, mathematics, computer science or engineering?";
  const DATA = "Do you have experience with analyzing data and generating metrics reports?";

  it("answers Yes from the degrees and the work on record", async () => {
    const by = await step([yn("deg", DEGREE), yn("data", DATA)], { company: "Boeing" });
    expect(by.deg).toMatchObject({ tool: "fill", value: "Yes" });
    expect(by.data).toMatchObject({ tool: "fill", value: "Yes" });
  });

  it("never reads a degree or experience off what the record does not show", () => {
    const p = ProfileSchema.parse({ ...user.profile, education: [{ school: "State U", degree: "Bachelor of Arts", field: "History", endDate: "2015-05" }] });
    expect(holdsDegree(DEGREE, p)).toBe(false);
    // A degree still being studied for is not held.
    const studying = ProfileSchema.parse({ ...user.profile, education: [{ school: "Georgia Tech", degree: "Master of Science", field: "Computer Science", endDate: "2027-05" }] });
    expect(holdsDegree(DEGREE, studying, new Date("2026-11-08"))).toBe(false);
    // A master's asked for, a bachelor's held.
    expect(holdsDegree("Do you have a Master's degree in computer science?", ProfileSchema.parse({ ...user.profile, education: [{ school: "DTU", degree: "Bachelor of Technology", field: "Computer Science", endDate: "2019-05" }] }))).toBe(false);
    expect(hasExperienceWith(DATA, ProfileSchema.parse({ ...user.profile, skills: [], experience: [{ company: "X", title: "PM", bullets: ["Shipped onboarding"] }] }))).toBe(false);
    // Something it cannot place is the candidate's.
    expect(hasExperienceWith("Do you have experience with analyzing data and FDA submissions?", user.profile)).toBe(false);
  });

  it("leaves the years with dashboards, ETL or Tableau, which the record does not state", async () => {
    const by = await step([yn("dash", "How many years of experience do you have with dashboards, reports, and KPIs?", ["0-1", "2-3", "4-5", "6+"])], { company: "Boeing" });
    expect(by.dash).toMatchObject({ tool: "leave" });
  });
});

describe("F.N.B.'s question about the posting", () => {
  const MD = yn("md", "Is the position you are applying to within the state of Maryland?");
  it("answers it from the posting's Workday address", async () => {
    const by = await step([MD], { company: "Fnbcorp", url: "https://fnbcorp.wd501.myworkdayjobs.com/en-US/FNBCORP/job/Pittsburgh-PA/Senior-Product-Manager---Merchant-Services_2026-01932/apply/applyManually" });
    expect(by.md).toMatchObject({ tool: "fill", value: "No" });
  });
  it("leaves it when the address names no place", async () => {
    const by = await step([MD], { company: "Fnbcorp", url: "https://example.test/apply" });
    expect(by.md?.tool).not.toBe("fill");
  });
});

describe("years questions", () => {
  it("answers J&J's years in roles aligned with the job description from the record's years", async () => {
    const by = await step([yn("jj", "How many years of experience do you have in roles or projects that closely align with the responsibilities outlined in the job description?", ["0 - 6 months", "6 - 11 months", "1 - 2 years", "3 - 4 years", "5 - 6 years", "7 - 8 years", "9 years", "10 or more years"])], { company: "JJ" });
    expect(by.jj).toMatchObject({ tool: "fill", value: "5 - 6 years" });
  });
  it("leaves Envista's years in Information Technology, a subject the record gives no years for", async () => {
    const by = await step([yn("it", "How many years of relevant experience do you have in Information Technology?", ["0-2", "3-5", "6-10", "10+"])], { company: "Envista" });
    expect(by.it).toMatchObject({ tool: "leave" });
    expect(by.it.reason).toMatch(/information technology/i);
  });
});

describe("Raymond James's question for former Federal Reserve staff", () => {
  it("is N/A for a candidate who never worked there", async () => {
    const by = await step([yn("frs", "If you were a previous employee or contractor of the Federal Reserve System and/or Consumer Financial Protection Bureau (CFPB), do you recall your work email address, worker ID, primary work location", ["Yes", "No", "N/A"])], { company: "RB" });
    expect(by.frs).toMatchObject({ tool: "fill", value: "N/A" });
  });
});

describe("the candidate's own questions, left with a reason they can act on", () => {
  it("names what is missing for each", async () => {
    const by = await step([
      yn("offer", "Have you ever been issued an offer by Caris Life Sciences?"),
      { uid: "eng", label: "Please disclose any current work engagements, full/part-time jobs, contract jobs, or freelance commitments that you currently have and intend to maintain while working for Caris Life Sciences.", kind: "textarea", required: true, status: "unanswered" },
      { uid: "own", label: "Please disclose current ownership in a company in the same industry as Caris.", kind: "textarea", required: true, status: "unanswered" },
      yn("bond", "Have you ever been refused a bond by a previous employer? A bond insures Frost in the event of a loss caused by dishonest or fraudulent acts. All Frost employees must be bonded."),
      { uid: "pay", label: "What is your most recent salary? (Base, Commission, and/or other wages)", kind: "text", required: true, status: "unanswered" },
      yn("lang", "Do you speak any other languages besides English?"),
      yn("eng2", "Indicate your proficiency of the English language:", ["Non-Speaker", "Basic", "Intermediate / Technical Conversation", "Advanced", "Fluent / Native Speaker"]),
      yn("hcp", "State and federal law require Abbott to track and report certain payments and transfers of value provided to certain health care professionals (HCPs) in connection with recruiting. Are you: (A) A physician", ["A", "B", "C"]),
      yn("debar", "Have you been suspended or debarred (or proposed to be suspended or debarred) from doing business with any governmental entity, including a state, federal or international entity?"),
      yn("fca", "Have you ever been found liable for a violation of the civil False Claims Act (31 U.S.C. §§ 3729-3733)?"),
      yn("min", "Do you meet the minimum education and years of experience required for the position?"),
      { uid: "leave", label: "Please list the companies where you have worked in the last 10 years and your Reason for Leaving each one.", kind: "textarea", required: true, status: "unanswered" },
    ], { company: "Caris Life Sciences" });
    const why = (uid: string) => { expect(by[uid]?.tool).toBe("leave"); return by[uid].reason ?? ""; };
    expect(why("offer")).toMatch(/made you an offer before/);
    expect(why("eng")).toMatch(/commitments/);
    expect(why("own")).toMatch(/ownership/);
    expect(why("bond")).toMatch(/refused a bond/);
    expect(why("pay")).toMatch(/past pay/);
    expect(why("lang")).toMatch(/no languages/);
    expect(why("eng2")).toMatch(/no languages/);
    expect(why("hcp")).toMatch(/health care professional/);
    expect(why("debar")).toMatch(/Debarment/);
    expect(why("fca")).toMatch(/False Claims Act/);
    expect(why("min")).toMatch(/minimum education/);
    expect(why("leave")).toMatch(/why you left/);
  });
});
