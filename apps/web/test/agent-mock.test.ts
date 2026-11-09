import { beforeAll, describe, expect, it } from "vitest";
import { ProfileSchema, emptyProfile, normalizeQuestion, type AgentStepRequest } from "@kestrel/shared";

process.env.KESTREL_PGLITE = "memory://";
process.env.KESTREL_SCHEDULER = "off";

const { getDb, schema } = await import("@/lib/db");
const { autopilotSettings } = await import("@/lib/db/schema");
const { agentStep, recordFor } = await import("@/lib/agent/harness");
const { agentConfig } = await import("@/lib/agent/providers");
const { mockModel } = await import("@/lib/agent/mock");
const E = (o: Record<string, string>) => o as unknown as NodeJS.ProcessEnv;

const observation = (): AgentStepRequest["observation"] => ({
  url: "https://acme.example/apply", step: "Application Questions",
  fields: [
    { uid: "name", label: "Full name", kind: "text", required: true, status: "filled", value: "Prabhjot Ahluwalia" },
    { uid: "why", label: "Why are you interested in this role?", kind: "textarea", required: true, status: "unanswered", maxLength: 1500 },
    { uid: "heard", label: "How did you hear about this position?", kind: "select", required: true, status: "unanswered", options: ["LinkedIn", "Company website", "Referral"] },
    { uid: "travel", label: "Are you willing to travel up to 25% of the time?", kind: "radio", required: true, status: "unanswered", options: ["Yes", "No"] },
    { uid: "years", label: "Do you have 5+ years of product management experience?", kind: "radio", required: true, status: "unanswered", options: ["Yes", "No"] },
    { uid: "kafka", label: "How many years have you worked with Kafka?", kind: "text", required: false, status: "unanswered" },
    { uid: "visa", label: "Will you now or in the future require visa sponsorship?", kind: "radio", required: true, status: "needs_you", options: ["Yes", "No"], sensitive: true, reason: "Your eligibility answer is not saved" },
    { uid: "privacy", label: "I have read and agree to the privacy notice", kind: "checkbox", required: true, status: "needs_you", consent: true },
    { uid: "cv", label: "Resume", kind: "file", required: true, status: "unanswered" },
  ],
});

let user: Awaited<ReturnType<typeof makeUser>>;
async function makeUser() {
  const db = await getDb();
  const base = emptyProfile();
  const profile = ProfileSchema.parse({
    ...base,
    basics: { ...base.basics, firstName: "Prabhjot Singh", lastName: "Ahluwalia", email: "owner@example.com", city: "Seattle", region: "Washington", country: "United States" },
    experience: [{ company: "Paytm", title: "Senior Product Manager", start: "2019-01", current: true, bullets: ["Led monetization for merchant payments"] }],
    skills: ["Payments", "Monetization"],
    extras: { ...base.extras, yearsExperience: 8 },
  });
  const [u] = await db.insert(schema.users).values({ email: "owner@example.com", passwordHash: "x", profile, families: [], onboarded: true, autopilot: autopilotSettings(undefined), resumeText: "Paytm — Senior Product Manager. Led monetization for merchant payments." }).returning();
  await db.insert(schema.answers).values({ userId: u.id, question: "How did you hear about us?", normalized: normalizeQuestion("How did you hear about us?"), answer: "Company website", source: "user" });
  return { ...u, profile: ProfileSchema.parse(u.profile), autopilot: autopilotSettings(u.autopilot) };
}
beforeAll(async () => { user = await makeUser(); process.env.KESTREL_OWNER_EMAIL = "owner@example.com"; });

describe("the stand-in model (KESTREL_AGENT=mock)", () => {
  it("is chosen by KESTREL_AGENT=mock, needs no key, and calls itself Haiku", () => {
    const c = agentConfig(E({ KESTREL_AGENT: "mock" }));
    expect("error" in c).toBe(false);
    if (!("error" in c)) { expect(c.preset).toBe("mock"); expect(c.provider.model).toBe("claude-haiku-5-5"); }
  });

  it("answers open questions from the record through the real loop, leaves the rest, and finishes", async () => {
    const provider = mockModel();
    const record = await recordFor(user.id, user.profile);
    const job = { title: "Senior PM, Payments", company: "Acme", description: "Own merchant payments and monetization.", url: "https://acme.example/jobs/1" };
    const first = await agentStep(user, { job, observation: observation(), allowConsent: true }, { provider, preset: "mock", record });
    const by = Object.fromEntries(first.actions.map((a) => [a.uid, a]));

    // Saved answer, matched to the option.
    expect(by.heard).toMatchObject({ tool: "fill", value: "Company website" });
    // Built-in drafter: 8 years ≥ 5, and a motivation answer from the profile.
    expect(by.years).toMatchObject({ tool: "fill", value: "Yes" });
    expect(by.why?.tool).toBe("fill");
    expect(by.why && "value" in by.why ? by.why.value : "").toMatch(/Paytm/);
    // The owner's rule (nothing left to them): a plain willingness question is a yes.
    expect(by.travel).toMatchObject({ tool: "fill", value: "Yes" });
    // A fact the record does not hold is left, with why.
    expect(by.kafka).toMatchObject({ tool: "leave" });
    // Acknowledgement ticked only because consent is allowed.
    expect(by.privacy).toMatchObject({ tool: "check", checked: true });
    // Eligibility and files: never touched, so the filler's own note stays.
    expect(by.visa).toBeUndefined();
    expect(by.cv).toBeUndefined();
    expect(first.done).toBe(false);
    expect(first.model).toBe("mock:claude-haiku-5-5");

    // The extension fills them and reports back; the page now shows them filled.
    const results = first.actions.map((a) => ({ id: a.id, ok: true, shown: a.tool === "fill" ? a.value : undefined }));
    const page = observation();
    for (const f of page.fields) if (first.actions.some((a) => a.uid === f.uid && a.tool !== "leave")) Object.assign(f, { status: "filled" });
    const second = await agentStep(user, { session: first.session, job, observation: page, results, allowConsent: true }, { provider, preset: "mock", record });
    expect(second.done).toBe(true);
    expect(second.actions).toHaveLength(0);
    expect(second.summary).toMatch(/Stand-in model/);
  });

  it("does not tick acknowledgements the candidate has not allowed", async () => {
    const record = await recordFor(user.id, user.profile);
    const out = await agentStep(user, { job: { title: "PM", company: "Acme" }, observation: observation(), allowConsent: false }, { provider: mockModel(), preset: "mock", record });
    expect(out.actions.find((a) => a.uid === "privacy")).toBeUndefined();
  });

  it("reads work mode and a former employer straight off the profile (Aderant, BRG)", async () => {
    const record = await recordFor(user.id, user.profile);
    const fields = [
      { uid: "mode", label: "Which of the following work arrangement options would you prefer?", kind: "listbox_button", required: true, status: "unanswered", options: ["I prefer to work in office full time", "I prefer a hybrid work arrangement", "I prefer remote work", "No preference"] },
      { uid: "brg", label: "If you were previously employed at BRG, please provide your work email address to match your previous record.", kind: "radio", required: true, status: "unanswered", options: ["Yes", "No"] },
      { uid: "axos", label: "Have you worked for any Axos company, including without limitation Axos Bank, Axos Clearing or Axos Invest?", kind: "listbox_button", required: true, status: "unanswered", options: ["Yes", "No"] },
      { uid: "heard2", label: "How Did You Hear About Us?", kind: "listbox_button", required: true, status: "unanswered", options: ["Contacted by McKesson Recruiter", "Employee Referral", "Job Board", "McKesson Career Site", "Recruitment Agency", "Social Media"] },
      { uid: "boeing", label: "Have you previously been issued a Boeing Employee Number (BEMSID)?", kind: "radio", required: true, status: "unanswered", options: ["Yes", "No"] },
      { uid: "paytm", label: "Have you previously worked at Paytm?", kind: "radio", required: true, status: "unanswered", options: ["Yes", "No"] },
      { uid: "brgText", label: "If you were previously employed at BRG, please provide your work email address.", kind: "text", required: true, status: "unanswered" },
    ];
    const out = await agentStep(user, { job: { title: "PM", company: "BRG" }, observation: { url: "https://brg.example/apply", step: null, fields } }, { provider: mockModel(), preset: "mock", record });
    const by = Object.fromEntries(out.actions.map((a) => [a.uid, a]));
    expect(by.mode).toMatchObject({ tool: "fill", value: "No preference" });
    expect(by.brg).toMatchObject({ tool: "fill", value: "No" });
    expect(by.brgText).toMatchObject({ tool: "fill", value: "N/A" });
    expect(by.axos).toMatchObject({ tool: "fill", value: "No" });
    expect(by.boeing).toMatchObject({ tool: "fill", value: "No" });
    expect(by.heard2).toMatchObject({ tool: "fill", value: "McKesson Career Site" });
    // They did work at Paytm: that is not a "no", and the details are theirs.
    expect(by.paytm?.tool).not.toBe("fill");
  });

  it("says yes to 'do you meet the minimums' only when the posting's years and degree are clearly met (Chamberlain)", async () => {
    const { meetsMinimums } = await import("@/lib/agent/mock");
    const p = user.profile; // 8 years, no degree on record
    expect(meetsMinimums(p, "5+ years of product management experience. Remote.")).toBe(true);
    expect(meetsMinimums(p, "10+ years of experience in product.")).toBe(false);
    expect(meetsMinimums(p, "Bachelor's degree and 5+ years of experience required.")).toBe(false);
    expect(meetsMinimums(p, "A great team.")).toBe(false);
    const withDegree = { ...p, education: [{ school: "X", degree: "Bachelor of Technology", field: "CS" }] } as typeof p;
    expect(meetsMinimums(withDegree, "Bachelor's degree and 5+ years of experience required.")).toBe(true);
    expect(meetsMinimums(withDegree, "Master's degree required; 3 years of relevant experience.")).toBe(false);

    const record = await recordFor(user.id, user.profile);
    const fields = [{ uid: "min", label: "Do you meet the minimum education and years of experience required for this position?", kind: "radio", required: true, status: "unanswered", options: ["Yes", "No"] }];
    const out = await agentStep(user, { job: { title: "PM", company: "Chamberlain", description: "What you bring: 5+ years of software product management experience." }, observation: { url: "https://c.example/apply", step: null, fields } }, { provider: mockModel(), preset: "mock", record });
    expect(out.actions.find((a) => a.uid === "min")).toMatchObject({ tool: "fill", value: "Yes" });
  });

  it("states the owner's plain preferences when nothing may be left to them: full-time, any time (Sysco)", async () => {
    const record = await recordFor(user.id, user.profile);
    const fields = [
      { uid: "type", label: "What type of employment are you looking for?", kind: "checkbox_group", required: true, status: "unanswered", options: ["Full-Time", "Part-Time", "Seasonal", "Contract", "Intern"] },
      { uid: "when", label: "What is the best time to contact you?", kind: "checkbox_group", required: true, status: "unanswered", options: ["Morning (8:00 am to 12:00 pm)", "Afternoon (12:00 pm to 04:00 pm)", "Anytime"] },
      { uid: "fired", label: "Have you ever been discharged or forced to resign from any position?", kind: "listbox_button", required: true, status: "unanswered", options: ["Yes", "No"] },
    ];
    const out = await agentStep(user, { job: { title: "PO", company: "Sysco" }, observation: { url: "https://sysco.example/apply", step: null, fields } }, { provider: mockModel(), preset: "mock", record });
    const by = Object.fromEntries(out.actions.map((a) => [a.uid, a]));
    expect(by.type).toMatchObject({ tool: "fill", value: "Full-Time" });
    expect(by.when).toMatchObject({ tool: "fill", value: "Anytime" });
    expect(by.fired?.tool).not.toBe("fill");
  });

  it("accepts what a form asks the owner to accept, and answers referral, location, salary, years and comfort from the record (round 2)", async () => {
    const { postedRange } = await import("@/lib/agent/mock");
    expect(postedRange("The base pay range is $150,000 - $190,000 per year.")).toEqual([150000, 190000]);
    expect(postedRange("Pay: $160K–$210K")).toEqual([160000, 210000]);
    expect(postedRange("Great benefits.")).toBeNull();
    const p = ProfileSchema.parse({ ...user.profile, basics: { ...user.profile.basics, city: "Atlanta", region: "Georgia", country: "United States" }, standing: { ...user.profile.standing, referredBy: "NA" }, eligibility: { ...user.profile.eligibility, over18: "yes" }, education: [{ school: "Georgia Institute of Technology", degree: "Master of Science", field: "Computer Science" }], extras: { ...user.profile.extras, salaryMin: 150000, salaryMax: 200000, yearsExperience: 5 } });
    const owner = { ...user, profile: p };
    const record = await recordFor(user.id, p);
    const fields = [
      { uid: "ccpa", label: "Please acknowledge that you have been provided with this CCPA disclosure.", kind: "combobox", required: true, status: "unanswered", options: ["Yes, I acknowledge that I have been provided with a copy of the CCPA Disclosure.", "No, I do not acknowledge receipt."] },
      { uid: "wing", label: "Wing Assistants are enrolled in a screen monitoring program for Quality Assurance purposes. Are you okay with this arrangement?", kind: "radio", required: true, status: "unanswered", options: ["Yes", "No"] },
      { uid: "privacy", label: "Applicant Privacy Statement", kind: "checkbox_group", required: true, status: "unanswered", options: ["By clicking this box and submitting your application, you consent to our Applicant Privacy Statement.", "By clicking this box and submitting your application, you consent to Strider Technologies conducting third-party background checks."] },
      { uid: "gdpr", label: "I acknowledge the GDPR Candidate Privacy Notice", kind: "radio", required: true, status: "unanswered", options: ["I am located", "I am not"] },
      // The filler marks it an acknowledgement (consent), as on the live RevenueCat form.
      { uid: "salx", label: "What are your annual base salary or hourly wage expectations for this role (eg: $80000 or $38)?", kind: "text", required: true, status: "unanswered" },
      { uid: "salr", label: "What is your desired hourly pay rate / annual salary for the position you are applying to?", kind: "text", required: true, status: "unanswered" },
      { uid: "salrange", label: "What is your desired salary range for this role?", kind: "text", required: true, status: "unanswered" },
      { uid: "u18", label: "Are you younger than 18 years old? Note: this question is used to avoid hiring minors.", kind: "listbox_button", required: true, status: "unanswered", options: ["Yes", "No"] },
      { uid: "hs", label: "Do you have a High School Diploma or equivalent?", kind: "radio", required: true, status: "unanswered", options: ["Yes", "No"] },
      { uid: "fbopt", label: "Facebook", kind: "text", required: false, status: "unanswered" },
      { uid: "gdpr2", label: "I acknowledge the GDPR Candidate Privacy Notice", kind: "radio", required: true, status: "needs_you", consent: true, options: ["I am located", "I am not"] },
      // A type-ahead with blank rows until something is typed (Mirantis).
      { uid: "city", label: "Where you are currently based", kind: "combobox", required: true, status: "unanswered", options: ["", "", ""] },
      { uid: "ref", label: "Did a current Defense Unicorn refer you to this position and, if so, who was it?", kind: "text", required: true, status: "unanswered" },
      { uid: "met", label: "Did you meet with or see Defense Unicorns while attending an event or conference (e.g. Kubecon)?", kind: "combobox", required: true, status: "unanswered", options: ["Yes", "No"] },
      { uid: "where", label: "This remote role requires being physically located in the US. For tax purposes, please share the location you would be working from.", kind: "text", required: true, status: "unanswered" },
      { uid: "pay", label: "Are your salary expectations aligned with the posted range for this role?", kind: "combobox", required: true, status: "unanswered", options: ["Yes", "No"] },
      { uid: "pm4", label: "Do you have more than 4 years working directly as a Product Manager?", kind: "button_group", required: true, status: "unanswered", options: ["Yes", "No"] },
      { uid: "fincrime", label: "Do you have more than 2 years recent experience working in financial crime systems?", kind: "button_group", required: true, status: "unanswered", options: ["Yes", "No"] },
      { uid: "onsite", label: "This role requires working onsite in our South San Francisco office 2–3 days per week. Will you be able to meet this requirement by your start date?", kind: "button_group", required: true, status: "unanswered", options: ["Yes", "No"] },
      { uid: "comfy", label: "How comfortable are you working on highly technical product areas and informing design decisions (e.g., APIs, data models, integrations)?", kind: "radio", required: true, status: "unanswered", options: ["Very comfortable – I regularly work at this level", "Somewhat comfortable", "Not comfortable", "Not applicable"] },
      { uid: "fb", label: "Facebook", kind: "text", required: true, status: "unanswered" },
      { uid: "xfka", label: "X (fka Twitter)", kind: "text", required: true, status: "unanswered" },
      { uid: "insta", label: "Instagram", kind: "text", required: true, status: "unanswered" },
      { uid: "metro", label: "If you are based in the US, what city/metro area do you reside in or closest to?", kind: "text", required: true, status: "unanswered" },
      // TRM Labs, 8 Nov 2026.
      { uid: "workloc", label: "What is your work location", kind: "text", required: true, status: "unanswered" },
      { uid: "hpemp", label: "To help us understand your preferences related to personal data and uses for future recruitment processes, are you an existing HP employee?", kind: "listbox_button", required: true, status: "unanswered", options: ["Yes", "No"] },
      { uid: "kira", label: "Are you comfortable coming into the office 4 days per week? The days are set by your team, which meets on Mondays.", kind: "radio", required: true, status: "unanswered", options: ["Yes", "No"] },
      { uid: "based", label: "Please add where you are based", kind: "text", required: true, status: "unanswered" },
      { uid: "isc", label: "InterSystems Employment History", kind: "checkbox_group", required: true, status: "unanswered", options: ["I have never worked at InterSystems", "I am a current InterSystems employee or intern", "I am a former InterSystems employee or intern"] },
      { uid: "jobloc", label: "Job Location", kind: "combobox", required: true, status: "unanswered", options: ["Able to work at job location", "Able to relocate to job location", "Unable to work or relocate to job location (remote work required)"] },
      { uid: "salnum", label: "What is your salary requirement for this type of role? (Number only please)", kind: "text", required: true, status: "unanswered" },
      { uid: "lucid", label: "Are you a current contractor for Lucid, or any of its entities?", kind: "radio", required: true, status: "unanswered", options: ["Yes", "No"] },
    ];
    const out = await agentStep(owner, { job: { title: "PM", company: "Acme", description: "The base pay range is $160,000 - $190,000." }, observation: { url: "https://acme.example/apply", step: null, fields }, allowConsent: true }, { provider: mockModel(), preset: "mock", record });
    const by = Object.fromEntries(out.actions.map((a) => [a.uid, a]));
    const v = (u: string) => (by[u] && "value" in by[u] ? (by[u] as { value: string }).value : by[u]?.tool);
    expect(v("ccpa")).toMatch(/^Yes, I acknowledge/);
    expect(v("wing")).toBe("Yes");
    expect(v("privacy")).toContain(" | ");
    expect(v("gdpr")).toBe("I am not");
    expect(v("gdpr2")).toBe("I am not");
    expect(by.fbopt?.tool).not.toBe("fill");
    expect(v("hs")).toBe("Yes");
    expect(v("u18")).toBe("No");
    expect(v("salx")).toBe("150000");
    expect(v("salr")).toBe("150000");
    expect(v("salrange")).toBe("150000-200000");
    expect(v("city")).toBe("Atlanta, Georgia, United States");
    expect(v("ref")).toBe("No");
    expect(v("met")).toBe("No");
    expect(v("where")).toBe("Atlanta, Georgia, United States");
    expect(v("pay")).toBe("Yes");
    expect(v("pm4")).toBe("Yes");
    expect(by.fincrime?.tool).not.toBe("fill");
    expect(v("onsite")).toBe("Yes");
    expect(v("comfy")).toBe("Somewhat comfortable");
    // Facebook and X: the network's own address (owner, 9 Nov 2026); other networks are still "N/A".
    expect(v("fb")).toBe("facebook.com");
    expect(v("xfka")).toBe("x.com");
    expect(v("insta")).toBe("N/A");
    expect(v("metro")).toBe("Atlanta, Georgia, United States");
    expect(v("workloc")).toBe("Atlanta, Georgia, United States");
    expect(v("hpemp")).toBe("No");
    expect(v("lucid")).toBe("No");
    expect(v("kira")).toBe("Yes");
    expect(v("isc")).toBe("I have never worked at InterSystems");
    expect(v("jobloc")).toBe("Able to relocate to job location");
    expect(v("salnum")).toBe("150000");
    expect(v("based")).toBe("Atlanta, Georgia, United States");

    // Without the consent rule, nothing is accepted.
    const strict = await agentStep(owner, { job: { title: "PM", company: "Acme" }, observation: { url: "https://acme.example/apply", step: null, fields: fields.slice(0, 3) }, allowConsent: false }, { provider: mockModel(), preset: "mock", record });
    expect(strict.actions.filter((a) => a.tool === "fill")).toHaveLength(0);
  });
  it("answers the Workday questions of 8 Nov from the record, and leaves what only the candidate knows", async () => {
    const p = ProfileSchema.parse({
      ...user.profile,
      basics: { ...user.profile.basics, phone: "4706312844", city: "Atlanta", region: "Georgia", country: "United States" },
      experience: [
        { company: "WebMD", title: "Senior Product Manager", start: "2026-08", current: true, bullets: ["Work on data products and onboarding"] },
        { company: "Paytm", title: "Senior Product Manager", start: "2025-04", end: "2025-12", bullets: ["Managed 2 PMs and 1 Data Analyst", "Shipped an internal LLM ops assistant (DeepSeek V3 + MCP-compliant tool APIs) deployed as a Slack bot for 180 merchant ops agents; reduced average handling time from 12 min to 3.5 min"] },
      ],
      education: [{ school: "Georgia Institute of Technology", degree: "Master of Science", field: "Computer Science" }],
      skills: ["Payments", "Fintech", "SQL", "Python", "LangChain", "MCP", "RAG pipelines", "AWS", "React", "FastAPI", "Docker", "n8n"],
      extras: { ...user.profile.extras, salaryMin: 150000, salaryMax: 200000, yearsExperience: 5 },
    });
    const owner = { ...user, profile: p };
    const record = await recordFor(user.id, p);
    const open = (uid: string, label: string, kind: string, options?: string[]) => ({ uid, label, kind, required: true, status: "unanswered", ...(options ? { options } : {}) });
    const fields = [
      open("phone", "Please confirm your 10-digit mobile phone number (without the country code) using numeric values only (no dashes, periods, parentheses)", "textarea"),
      { uid: "period", label: "What are your salary expectations?", kind: "listbox_button", required: true, status: "filled", value: "Annual Salary" },
      open("amount", "Please include the amount. (The amount should be a numeric value and greater than 0)", "text"),
      open("years", "Please mention your relevant years of experience.", "listbox_button", ["1 Year", "2 Years", "3 Years", "4 Years", "5 Years", "6 Years"]),
      open("code", "Please mention your Top 5 programming skills.", "textarea"),
      open("domain", "What are your Industry and Domain Experience?", "textarea"),
      open("frb", "Are you, or have you ever been, a contractor for the Federal Reserve System and/or Consumer Financial Protection Bureau (CFPB)?", "listbox_button", ["Yes", "No"]),
      open("frb2", "If you were a previous employee or contractor of the Federal Reserve System and/or Consumer Financial Protection Bureau (CFPB), do you have a separation date?", "listbox_button", ["Yes", "No", "N/A"]),
      open("cambium", "Are you currently engaged as a temp or contractor in any capacity at Cambium Learning Group, Inc.?", "listbox_button", ["Yes", "No"]),
      open("ngc", "Have you ever performed services for Northrop Grumman as a contractor/contingent worker; or have you been issued a Northrop Grumman badge?", "listbox_button", ["Yes", "No"]),
      open("tools", "Which AI tools have you used in your work, education, or personal projects? Please list the tools you have experience with.", "textarea"),
      open("example", "Describe a specific example of how you used AI to help complete a task, solve a problem, or improve a result.", "textarea"),
      open("fit", "Explain why you believe you are the ideal candidate for this position", "textarea"),
      open("travel", "What percentage are you willing to travel for work purposes?", "listbox_button", ["0%", "5%", "10%", "25%", "50%", "75%", "100%"]),
      open("mode", "What type of role are you seeking?", "listbox_button", ["Remote", "On Site", "Hybrid"]),
      // Only the candidate knows these.
      open("offer", "Have you ever been issued an offer by Caris Life Sciences?", "listbox_button", ["Yes", "No"]),
      open("lang", "Do you speak any other languages besides English?", "listbox_button", ["Yes", "No"]),
      open("refphone", "Please enter the phone number of your reference", "text"),
      open("eval", "When using AI, how do you evaluate the output before relying on it or sharing with others?", "textarea"),
    ];
    const job = { title: "Product Manager", company: "Acme", description: "Location: Remote. Travel up to 10% of the time. Own payments products." };
    const out = await agentStep(owner, { job, observation: { url: "https://acme.wd1.myworkdayjobs.com/apply", step: "Application Questions", fields }, allowConsent: true }, { provider: mockModel(), preset: "mock", record });
    const by = Object.fromEntries(out.actions.map((a) => [a.uid, a]));
    const v = (u: string) => (by[u] && "value" in by[u] ? (by[u] as { value: string }).value : by[u]?.tool);
    expect(v("phone")).toBe("4706312844");
    expect(v("amount")).toBe("150000");
    expect(v("years")).toBe("5 Years");
    expect(v("code")).toBe("SQL, Python, LangChain, React, FastAPI");
    expect(v("domain")).toBe("Payments and Fintech, in roles at WebMD and Paytm.");
    expect(v("frb")).toBe("No");
    expect(v("frb2")).toBe("N/A");
    expect(v("cambium")).toBe("No");
    expect(v("ngc")).toBe("No");
    expect(v("tools")).toBe("I have used LangChain, MCP, RAG pipelines, n8n and DeepSeek V3.");
    expect(v("example")).toMatch(/^At Paytm, as Senior Product Manager, I shipped an internal LLM ops assistant .*, and reduced average handling time/);
    expect(v("fit")).toMatch(/^I have 5 years of experience, and I am currently Senior Product Manager at WebMD\. At Paytm I shipped/);
    expect(v("travel")).toBe("10%");
    expect(v("mode")).toBe("Remote");
    for (const u of ["offer", "lang", "refphone", "eval"]) expect(by[u]?.tool).not.toBe("fill");

    // The amount is only the yearly figure when the period chosen above it is a year; hourly is not on the record.
    const hourly = fields.map((f) => (f.uid === "period" ? { ...f, value: "Hourly" } : f)).filter((f) => f.uid === "period" || f.uid === "amount");
    const h = await agentStep(owner, { job, observation: { url: "https://acme.wd1.myworkdayjobs.com/apply", step: null, fields: hourly } }, { provider: mockModel(), preset: "mock", record });
    expect(h.actions.find((a) => a.uid === "amount")?.tool).not.toBe("fill");
    // With no travel figure in the posting, up to a quarter of the time.
    const t = await agentStep(owner, { job: { title: "PM", company: "Caris", description: "Willingness to travel regularly." }, observation: { url: "https://x.example/apply", step: null, fields: [open("t2", "If applicable, what percent of time are you willing to travel to work?", "listbox_button", ["0%-25%", "25%-50%", "50%-75%", "75%-100%"])] } }, { provider: mockModel(), preset: "mock", record });
    expect(t.actions.find((a) => a.uid === "t2")).toMatchObject({ tool: "fill", value: "0%-25%" });
  });
});
