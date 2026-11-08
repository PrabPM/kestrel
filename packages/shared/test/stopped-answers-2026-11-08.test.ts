import { describe, expect, it } from "vitest";
import { ProfileSchema, classifyField, interviewAiPolicy, matchOption, payPeriod, resolveChoice, resolveFor, resolveValue, salaryAnswer, salaryOption } from "../src";

/**
 * Runs that stopped on 8 Nov 2026 on required questions the owner's record already answers (or that only needed the
 * right row picked). The record here is the owner's as far as these questions go.
 */
const owner = ProfileSchema.parse({
  basics: { firstName: "Prabhjot Singh", lastName: "Ahluwalia", email: "owner@example.com", city: "Atlanta", region: "Georgia", country: "United States", address: "1264 Barnes St NW", postalCode: "30318" },
  eligibility: { usCitizen: "yes", authorizedToWork: "yes", needsSponsorship: "no", over18: "yes", citizenship: "United States" },
  standing: { nonCompete: "no", confidentiality: "no", acknowledge: "yes", aiScreening: "yes", aiPolicy: "yes" },
  extras: { howHeard: "LinkedIn", salaryMin: 150000, salaryMax: 200000, salaryCurrency: "USD", willingToRelocate: "yes" },
});
const key = (label: string, options: string[] = [], choice = true) => classifyField({ label, choice, options }).key;
/** What Kestrel would choose: the question's own reading first, then the profile's value matched to a row. */
const choose = (label: string, options: string[], p = owner) => {
  const k = key(label, options);
  const i = resolveChoice(k, label, options, p);
  if (i >= 0) return options[i];
  const r = resolveFor(k, label, p);
  if (r.kind !== "value") return "";
  const j = matchOption(k, r.value, options);
  return j >= 0 ? options[j] : "";
};

describe("restrictive agreements (BDX, NCR)", () => {
  const BDX = "Do you have any agreements with your current or former employer that could potentially prohibit or limit your employment with BD? This would include agreements such as, but not limited to, the following: non-compete, non-solicitation";
  const NCR = "Are you subject to a non-compete agreement, a non-solicitation agreement, or any other potential restriction to your employment? Please understand it is your responsibility to notify NCR Voyix hiring";

  it("reads BD's agreements question as the non-compete question, answered No from the standing answer", () => {
    expect(key(BDX)).toBe("non_compete");
    expect(choose(BDX, ["Yes", "No"])).toBe("No");
  });

  it("reads it as both questions when it also names confidentiality agreements: No only because neither applies", () => {
    const both = `${BDX}, non-disclosure or confidentiality agreements.`;
    expect(key(both)).toBe("confidentiality");
    expect(choose(both, ["Yes", "No"])).toBe("No");
    expect(choose(both, ["Yes", "No"], { ...owner, standing: { ...owner.standing, confidentiality: "yes" } })).toBe("Yes");
  });

  it("keeps NCR's question a non-compete question when its note mentions confidential information (it fell to 'never filled')", () => {
    const full = `${NCR}. NCR Voyix does not want you to use or disclose any confidential information belonging to a former employer.`;
    expect(key(NCR)).toBe("non_compete");
    expect(key(full)).toBe("non_compete");
    expect(choose(full, ["Yes", "No"])).toBe("No");
  });

  it("still refuses the reversed wording and different legal questions", () => {
    expect(key("Please confirm that you are not subject to any non-compete agreement.")).toBe("restricted");
    // A regulator's ban is the candidate's own answer (Profile → regulatory history), never inferred (owner-facts.test.ts).
    expect(key("Has the Federal Reserve Bank or any other regulatory agency prohibited you from working at any financial institution?")).toBe("regulatory_history");
    expect(classifyField({ label: "If yes, please explain the action the Federal Reserve Bank took to prohibit you from working at a bank", choice: false }).why).toBe("Regulatory history");
    expect(key("Have you ever been convicted of a felony?")).toBe("conviction");
  });
});

describe("pay asked as 'Annual Gross / Monthly Gross' (NCR)", () => {
  const q = "What is your Desired Annual Gross /Monthly Gross Salary?";
  it("is a yearly question, so the annual row is chosen", () => {
    expect(payPeriod(q)).toBe("year");
    expect(payPeriod("What is your desired monthly salary?")).toBe("month");
    expect(salaryOption(owner, q, ["Annual Gross Salary", "Monthly Gross Salary"])).toBe(0);
  });
  it("gives one yearly figure in a number box", () => {
    expect(salaryAnswer(owner, q, true)).toBe("175000");
  });
});

describe("immigration (Acxiom)", () => {
  const q = "Do you have a pending or approved immigration process? ​";
  it("is No for a citizen and the candidate's own otherwise", () => {
    expect(key(q, ["Yes", "No"])).toBe("immigration_pending");
    expect(choose(q, ["Yes", "No"])).toBe("No");
    expect(resolveValue("immigration_pending", { ...owner, eligibility: { ...owner.eligibility, usCitizen: "no" } })).toEqual({ kind: "empty" });
  });
  it("leaves a question asking which process alone", () => {
    expect(key("If yes, please describe your pending immigration petition", [])).not.toBe("immigration_pending");
  });
});

describe("work authorization worded as a statement (Northwest)", () => {
  it("answers Yes from authorizedToWork", () => {
    const q = "I am legally authorized for employment in the United States and understand my employment will be contingent on proper documentation";
    expect(key(q, ["Yes", "No"])).toBe("work_authorization");
    expect(choose(q, ["Yes", "No"])).toBe("Yes");
  });
});

describe("AEDT consent with Opt-In / Opt-Out rows (Urban Outfitters)", () => {
  it("is the AI-screening consent, and takes Opt-In", () => {
    const q = "Consent to use of Automated Employment Decision Tools";
    expect(key(q, ["Opt-In", "Opt-Out"])).toBe("ai_screening");
    expect(choose(q, ["Opt-In", "Opt-Out"])).toBe("Opt-In");
    expect(choose(q, ["Opt-In", "Opt-Out"], { ...owner, standing: { ...owner.standing, aiScreening: "no" } })).toBe("Opt-Out");
    // MSK's wording still reads the same way.
    expect(matchOption("ai_screening", "yes", ["Yes, I want to opt out", "No, I do not want to opt out"])).toBe(1);
  });
  it("lets an acknowledgement take an Opt-In row", () => {
    expect(matchOption("acknowledgement", "yes", ["Opt-In", "Opt-Out"])).toBe(0);
  });
});

describe("an AI-use rule for interviews (Santander)", () => {
  const q = "Santander values authenticity and transparency throughout our recruitment processes. Candidates are prohibited from recording interviews, using AI tools (including but not limited to notetaking, quest";
  it("is accepted only from the candidate's standing answer", () => {
    expect(key(q)).toBe("ai_policy");
    expect(choose(q, ["Yes", "No"])).toBe("Yes");
    expect(choose(q, ["I acknowledge", "I do not acknowledge"])).toBe("I acknowledge");
    expect(resolveValue("ai_policy", { ...owner, standing: { ...owner.standing, aiPolicy: null } })).toEqual({ kind: "empty" });
  });
  it("never covers the application Kestrel fills", () => {
    const app = "Candidates are prohibited from using AI tools to complete the application or during interviews. Do you agree?";
    expect(key(app)).toBe("restricted");
    expect(interviewAiPolicy(app.toLowerCase())).toBe(false);
    expect(key("Please do not use ChatGPT or any other AI tools to write your responses.")).toBe("restricted");
    expect(interviewAiPolicy(q.toLowerCase())).toBe(true);
  });
});

describe("iCIMS login and address (CAPTRUST, Urban Outfitters, H&R Block)", () => {
  it("reads a bare 'Username' as the sign-in email, and nothing longer", () => {
    expect(key("Username", [], false)).toBe("email");
    expect(key("User Name", [], false)).toBe("email");
    expect(key("GitHub username", [], false)).toBe("github");
    expect(key("Twitter username", [], false)).not.toBe("email");
  });
  it("chooses the address lookup's row for the record's own street, however it abbreviates", () => {
    const rows = ["— Enter Manually —", "1264 Barnes Street NW, Atlanta, GA, USA"];
    expect(matchOption("address", "1264 Barnes St NW", rows)).toBe(1);
    expect(matchOption("address", "1264 Barnes St NW", ["— Enter Manually —", "1246 Barnes Street NW, Atlanta, GA, USA"])).toBe(-1);
    expect(matchOption("address", "1264 Barnes St NW", ["— Enter Manually —", "1264 Barnes Street NW, Atlanta, GA, USA", "1264 Barnes St NW, Atlanta, TX, USA"])).toBe(-1);
  });
});

describe("how-heard rows", () => {
  it("reads LinkedIn as a job posting where the list has no LinkedIn row (iCIMS's 'Please specify')", () => {
    expect(matchOption("how_heard", "LinkedIn", ["", "Contacted by Recruiter", "Job Posting"])).toBe(2);
    expect(matchOption("how_heard", "LinkedIn", ["Company Website", "LinkedIn", "Job Posting"])).toBe(1);
    // A "Job Board" row is a Workday branch that need not hold LinkedIn: not this.
    expect(matchOption("how_heard", "LinkedIn", ["Campus", "Job Board", "Other"])).toBe(2);
    // Westlake's list offers no such row: still the candidate's.
    expect(matchOption("how_heard", "LinkedIn", ["Advertising", "Recruiter", "Career Fair"])).toBe(-1);
  });
});
