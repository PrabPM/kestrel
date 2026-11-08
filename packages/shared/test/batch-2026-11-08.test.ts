import { describe, expect, it } from "vitest";
import { ProfileSchema, classifyByOptions, classifyField, emptyProfile, matchOption, residenceAnswer, resolveChoice, resolveFor, resolveValue, salaryOption } from "../src";

/** Questions the 8 Nov 2026 Autopilot batch read wrongly. */
describe("questions from the 8 Nov 2026 batch", () => {
  const key = (label: string, choice = true) => classifyField({ label, choice }).key;

  it("knows a former-employee question that also names an agency acting for the employer (AlphaSense)", () => {
    expect(key("Have you previously been employed by AlphaSense or any of its entities; or by an agency representing AlphaSense?")).toBe("previous_employee");
    // An agency in its own right is still someone else's question.
    expect(key("Have you ever been employed by a government agency?")).not.toBe("previous_employee");
    expect(key("Have you previously been employed by Real Chemistry?")).toBe("previous_employee");
  });

  it("does not read a degree still being studied for as a former-employee question, nor as the profile's degree (USAFacts)", () => {
    expect(key("What degree are you currently working toward?")).not.toBe("previous_employee");
    expect(key("What degree are you currently working toward?")).not.toBe("degree");
    expect(key("Do you currently work for USAFacts?")).toBe("previous_employee");
  });

  it("reads 'highest level of completed education' as the degree (Gemini)", () => {
    expect(key("What is your highest level of completed education?")).toBe("degree");
    expect(key("Highest level of education")).toBe("degree");
  });

  it("chooses the yearly row of a pay-period list beside the amount (Sysco)", () => {
    const p = ProfileSchema.parse({ ...emptyProfile(), extras: { ...emptyProfile().extras, salaryMin: 150000, salaryMax: 200000 } });
    const q = "What is your salary expectation (USD)? Do not include a dollar sign or a comma.";
    expect(salaryOption(p, q, ["Hourly", "Annual Salary"])).toBe(1);
    expect(salaryOption(p, "Desired hourly rate", ["Hourly", "Annual Salary"])).toBe(-1);
    expect(salaryOption(p, q, ["$100k–$150k", "$150k–$200k", "$200k+"])).toBe(1);
  });

  it("reads Oracle's \"Link 1\" as the LinkedIn profile, and iCIMS's phone block (Type, Number)", () => {
    expect(key("Link 1", false)).toBe("linkedin");
    expect(key("Link 2", false)).not.toBe("linkedin");
    expect(key("Number", false)).toBe("phone");
    expect(key("Street and House Number", false)).not.toBe("phone");
    expect(classifyByOptions(["", "Mobile", "Home", "Email"].filter(Boolean))).toBe("phone_type");
    expect(classifyByOptions(["Home", "Office", "Remote"])).toBeNull();
  });

  it("answers where the candidate lives, and where the posting is, from the profile (Prosper, Unify, ŌURA, Lila, F.N.B.)", () => {
    const base = emptyProfile();
    const p = ProfileSchema.parse({ ...base, basics: { ...base.basics, city: "Atlanta", region: "Georgia", country: "United States" } });
    expect(residenceAnswer("Do you live in the San Francisco Bay Area?", p)).toBe("no");
    expect(residenceAnswer("Are you located in San Francisco or New York City?", p)).toBe("no");
    expect(residenceAnswer("Are you local to Los Angeles and willing to work in our Playa Vista HQ 3 days a week?", p)).toBe("no");
    expect(residenceAnswer("Are you located in eastern time zone?", p)).toBe("yes");
    expect(residenceAnswer("Are you based in the Pacific time zone?", p)).toBe("no");
    expect(residenceAnswer("Do you currently reside within the continental United States?", p)).toBe("yes");
    expect(residenceAnswer("Do you live in the Atlanta metro area?", p)).toBe("yes");
    expect(residenceAnswer("Do you currently live in Georgia?", p)).toBe("yes");
    expect(residenceAnswer("Is the position you are applying to within the state of Maryland?", p, "Pittsburgh, PA")).toBe("no");
    expect(residenceAnswer("Is the position you are applying to within the state of Maryland?", p, "Baltimore, MD")).toBe("yes");
    expect(residenceAnswer("Is the position you are applying to within the state of Maryland?", p, "")).toBeNull();
    // Nothing Kestrel can place: the candidate's to answer.
    expect(residenceAnswer("Do you live within 30 miles of our office?", p)).toBeNull();
    expect(residenceAnswer("Have you worked in a regulated industry?", p)).toBeNull();
    expect(classifyField({ label: "Is the position you are applying to within the state of Maryland?", choice: true }).key).not.toBe("state");
    expect(classifyField({ label: "Where do you currently live?", choice: true }).key).toBe("location");
  });

  it("does not read Oracle's relocation length or reason as the yes / no (Photon)", () => {
    expect(key("Length of Willing to Relocate", false)).not.toBe("relocate");
    expect(key("Relocation Reason", false)).not.toBe("relocate");
    expect(key("Are you willing to relocate?")).toBe("relocate");
  });

  it("reads a former-employee question whose follow-up asks for the old work email (EverCommerce)", () => {
    expect(key("Have you worked for EverCommerce or one of our portfolio businesses in the past? If so, please provide your most recent work email address and your most recent manager's name.")).toBe("previous_employee");
    expect(key("What email address did you use when you worked for us before?", false)).not.toBe("previous_employee");
  });

  it("reads 'Are you a previous UMG employee?' as the former-employee question", () => {
    expect(key("Are you a previous UMG employee?")).toBe("previous_employee");
  });

  it("reads 'legally eligible for employment in the country of the position' as work authorization (Aderant)", () => {
    expect(key("Are you legally eligible for employment in the country of the position in which you are applying?")).toBe("work_authorization");
  });

  it("reads 'Desired Annual Pay:' as the salary question (MSK)", () => {
    expect(key("Desired Annual Pay:", false)).toBe("salary");
    expect(key("Desired pay", false)).toBe("salary");
  });

  it("reads an OPT question as a student-visa question, answered no only for a citizen (Cccis)", () => {
    expect(key("Are you currently in a period of Optional Practical Training (OPT)?")).toBe("student_visa");
    expect(key("Are you on STEM OPT?")).toBe("student_visa");
    expect(key("Would you like to opt in to text messages about your application?")).not.toBe("student_visa");
    const base = emptyProfile();
    expect(resolveValue("student_visa", { ...base, eligibility: { ...base.eligibility, usCitizen: "yes" } })).toEqual({ kind: "value", value: "no" });
    expect(resolveValue("student_visa", { ...base, eligibility: { ...base.eligibility, usCitizen: "no" } })).toEqual({ kind: "empty" });
  });

  it("reads 'temporary permit or permanent' as the kind of work authorization, permanent only for a citizen (Recar)", () => {
    const opts = ["I have an active temporary work permit", "I am authorized to work permanently in the country"];
    expect(classifyByOptions(opts)).toBe("work_permit_kind");
    const base = emptyProfile();
    const citizen = resolveValue("work_permit_kind", { ...base, eligibility: { ...base.eligibility, usCitizen: "yes" } });
    expect(citizen).toEqual({ kind: "value", value: "permanent" });
    expect(matchOption("work_permit_kind", "permanent", opts)).toBe(1);
    expect(resolveValue("work_permit_kind", { ...base, eligibility: { ...base.eligibility, usCitizen: "no" } })).toEqual({ kind: "empty" });
    expect(classifyByOptions(["Yes", "No"])).not.toBe("work_permit_kind");
  });

  it("reads the owner's legal standing answers in employers' own words (8 Nov 2026, second pass)", () => {
    expect(key("Have you ever been discharged or forced to resign from any position?")).toBe("discharged");
    expect(key("Have you ever been involuntarily discharged or asked to resign from a position?")).toBe("discharged");
    expect(key("Do you have any active non-compete, non-solicit, confidentiality, and/or non-disclosure agreements with your current or previous employer?")).toBe("confidentiality");
    expect(key("Are you subject to an agreement with your current or former employer that includes confidentiality, non-competition or other provisions?")).toBe("confidentiality");
    expect(key("Do you have any agreement that would restrict your ability to perform the duties of the position for which you are applying, including but not limited to a non-compete or non-solicitation agreement?")).toBe("non_compete");
    expect(key("A comprehensive background check may consist of prior employment verification, education confirmation, criminal record check and drug testing. If extended a job offer, are you willing to submit to a comprehensive background check?")).toBe("background_check");
    expect(key("Have you ever been convicted of a felony?")).not.toBe("background_check");
    expect(key("At MSK, we use an AI feature that helps compare the experience and skills in your application to the minimum requirements in the job description, but it doesn't make any hiring decisions. Would you like to opt out?")).toBe("ai_screening");
    expect(key("By selecting Yes, I am consenting to the use of AI for evaluating my candidacy.")).toBe("ai_screening");
    expect(key("Please review and acknowledge Roblox's Candidate Arbitration Agreement", false)).toBe("arbitration");
    expect(key("Do you have a valid driver's license?")).toBe("drivers_license");
    expect(key("Driver's license number", false)).toBe("restricted");
    expect(key("I have reviewed and acknowledge the compensation range for this position.")).toBe("acknowledgement");
    expect(key("How do you use AI in your day-to-day work?", false)).not.toBe("ai_screening");
  });

  it("answers them from the standing answers, and picks the right row", () => {
    const base = emptyProfile();
    const p = { ...base, standing: { ...base.standing, discharged: "no" as const, confidentiality: "no" as const, nonCompete: "no" as const, aiScreening: "yes" as const, arbitration: "yes" as const, driversLicense: "yes" as const } };
    expect(resolveValue("discharged", p)).toEqual({ kind: "value", value: "no" });
    expect(resolveValue("confidentiality", p)).toEqual({ kind: "value", value: "no" });
    expect(resolveValue("confidentiality", { ...p, standing: { ...p.standing, nonCompete: null } })).toEqual({ kind: "empty" });
    expect(resolveValue("drivers_license", p)).toEqual({ kind: "value", value: "yes" });
    expect(matchOption("ai_screening", "yes", ["Yes, I want to opt out", "No, I do not want to opt out"])).toBe(1);
    expect(matchOption("ai_screening", "yes", ["Yes", "No"])).toBe(0);
    expect(matchOption("ai_screening", "no", ["Yes, I want to opt out", "No, I do not want to opt out"])).toBe(0);
    expect(matchOption("arbitration", "yes", ["I acknowledge and agree", "I do not agree"])).toBe(0);
  });

  it("reads export-control, clearance, sanctions, citizenship-status and prefix questions (round 2)", () => {
    expect(key("Are you a U.S. citizen, lawful permanent resident of the U.S., protected individual as defined by 8 U.S.C. 1324b(a)(3), or eligible to obtain the required authorizations from the U.S. Department of State?")).toBe("us_person");
    expect(key("U.S. Export Control laws require that access to certain technical information be limited to U.S. Persons (U.S. Citizens and Lawful Permanent Residents/Green Card Holders) and individuals granted appropriate licenses. Are you a U.S. Person?")).toBe("us_person");
    expect(key("Do you currently hold a security clearance?")).toBe("clearance");
    expect(key("Are you legally allowed to work in the US?")).toBe("work_authorization");
    expect(key("Background Check")).toBe("background_check");
    expect(key("Prefix")).toBe("prefix");
    expect(classifyByOptions(["Citizen or permanent resident of Cuba, Iran, North Korea, or Syria", "Ordinarily a resident of Russia or Belarus", "None of the above"])).toBe("sanctions");
    expect(classifyByOptions(["None", "Interim Public Trust", "Public Trust", "Confidential", "Secret", "Top Secret"])).toBe("clearance");
    expect(matchOption("clearance", "no", ["None", "Interim Public Trust", "Secret"])).toBe(0);
    expect(matchOption("citizenship", "United States", ["U.S. Citizen or U.S. National", "U.S. Permanent Resident (Green Card)", "Other"])).toBe(0);
    expect(matchOption("sanctions", "none", ["Citizen of Cuba", "None of the above"])).toBe(1);
    expect(matchOption("prefix", "Mr.", ["Mr.", "Mrs.", "Ms."])).toBe(0);
    const base = emptyProfile();
    const us = { ...base, basics: { ...base.basics, country: "United States" }, eligibility: { ...base.eligibility, citizenship: "United States" } };
    expect(resolveValue("sanctions", us)).toEqual({ kind: "value", value: "none" });
    expect(resolveValue("prefix", { ...base, demographics: { ...base.demographics, gender: "decline" as const, genderIfRequired: "male" as const } })).toEqual({ kind: "value", value: "Mr." });
    expect(resolveValue("prefix", { ...base, demographics: { ...base.demographics, gender: "decline" as const } })).toEqual({ kind: "empty" });
  });
  it("reads bank-form legal questions as the record's conviction and non-compete answers (Frost Bank)", () => {
    expect(classifyField({ label: "Have you ever pled guilty, no contest, been given deferred adjudication, or been found guilty of a crime?", choice: true }).key).toBe("conviction");
    expect(classifyField({ label: "Are you subject to or bound by any covenant, agreement, or order that in any way restricts your ability to perform services for an employer (such as a non-solicitation agreement)?", choice: true }).key).toBe("non_compete");
    // The follow-ups stay the candidate's.
    expect(classifyField({ label: "If so, please explain the conviction", choice: false }).key).not.toBe("conviction");
  });
  it("matches text-message opt-ins worded as the act (Walmart, 1-800 Contacts)", () => {
    expect(matchOption("marketing_consent", "yes", ["Opt-In to receive text messages from Walmart", "Opt-Out from receiving text messages from Walmart"])).toBe(0);
    expect(matchOption("marketing_consent", "no", ["Opt-In to receive text messages from Walmart", "Opt-Out from receiving text messages from Walmart"])).toBe(1);
    expect(matchOption("marketing_consent", "yes", ["I understand and agree"])).toBe(0);
    expect(matchOption("marketing_consent", "yes", ["Yes", "No"])).toBe(0);
    expect(classifyField({ label: "Use SMS for communication", choice: false }).key).toBe("marketing_consent");
    // "(or older)" in brackets (Commerce Bank).
    expect(classifyField({ label: "Are you 18 years old (or older)?", choice: true }).key).toBe("over_18");
  });
});

/** Workday Application Questions / Voluntary Disclosures left for the owner on 8 Nov 2026 that the record answers. */
describe("Workday questions the record answers (8 Nov 2026, second pass)", () => {
  const owner = ProfileSchema.parse({
    basics: { city: "Atlanta", region: "Georgia", country: "United States", linkedin: "https://www.linkedin.com/in/example" },
    eligibility: { authorizedToWork: "yes", needsSponsorship: "no", usCitizen: "yes", citizenship: "United States" },
    standing: { governmentEmployee: "no", conflictOfInterest: "no", relatedToEmployee: "no" },
    demographics: { race: "decline", gender: "decline", hispanic: "decline" },
    extras: { earliestStart: "2026-12-01", noticePeriod: "2 weeks" },
  });
  /** What the filler would choose from Yes / No (or the given rows) for this label, and under which key. */
  const ask = (label: string, options = ["Yes", "No"]) => {
    const key = classifyField({ label, choice: true }).key;
    const r = resolveFor(key, label, owner);
    return { key, answer: r.kind === "value" ? options[matchOption(key, r.value, options)] : undefined };
  };

  it("declines on a list whose decline row says \"Undeclared\" (Amcor)", () => {
    const rows = ["American Indian or Alaska Native (Not Hispanic or Latino) (United States of America)", "Asian (Not Hispanic or Latino) (United States of America)", "Hispanic or Latino (United States of America)", "Undeclared (United States of America)", "White (Not Hispanic or Latino) (United States of America)"];
    expect(ask("Please enter your ethnicity.", rows)).toEqual({ key: "race", answer: "Undeclared (United States of America)" });
  });

  it("reads government-official questions in HD Supply's and Boeing's words as government service", () => {
    expect(ask("Do you now have personal and substantial responsibility on behalf of a U.S. Government federal agency for a matter (e.g.contract, application, audit, investigation) involving HD Supply?")).toEqual({ key: "government_employee", answer: "No" });
    // Read as a veteran question before (its rows were Yes / No).
    expect(ask("3) Are you currently, or within the last three (3) years, have you been: An employee of non-U.S. government or state-owned, controlled or operated entities?")).toEqual({ key: "government_employee", answer: "No" });
  });

  it("reads GSK's relationships question as conflict of interest, and BCBSAZ's as relatives at the company", () => {
    expect(ask("Do you have any relationships or connections with an individual, business or organization (such as a board position, personal relationship, or ownership interest) that could affect your work at GSK?")).toEqual({ key: "conflict_of_interest", answer: "No" });
    expect(ask("Does anyone with whom you have a Personal Relationship work for BCBSAZ or one of its subsidiaries or affiliates?")).toEqual({ key: "employee_relations", answer: "No" });
    // Whether they (or the candidate) worked for someone else is not that question: the candidate's.
    expect(ask("Within the past year, have you or anyone with whom you have a Personal Relationship worked as an employee, consultant, agent or broker, or served as a director of a health plan?").key).toBe("custom");
  });

  it("reads 'legally permitted to reside and work' as work authorization (Cambium Learning)", () => {
    expect(ask("This position is located full-time in the United States. Are you legally permitted to reside and work in the United States where this position is located?")).toEqual({ key: "work_authorization", answer: "Yes" });
  });

  it("answers 'Do you have a LinkedIn profile?' from the link on record (CSI), and nothing else that names LinkedIn", () => {
    expect(ask("Do you have a LinkedIn profile?")).toEqual({ key: "linkedin", answer: "Yes" });
    expect(ask("Did you hear about this role on LinkedIn?").key).not.toBe("linkedin");
  });

  it("says No to living in another country (ABC Fitness), and leaves moving there to the relocation rules", () => {
    expect(residenceAnswer("Do you currently reside within Canada?", owner)).toBe("no");
    expect(residenceAnswer("Are you located in India?", owner)).toBe("no");
    expect(residenceAnswer("Are you based in Canada or willing to relocate there?", owner)).toBeNull();
    expect(residenceAnswer("Do you currently reside within the continental United States?", owner)).toBe("yes");
  });

  it("chooses the week a candidate can start from, the later of the start date and the notice (Synechron)", () => {
    const weeks = ["1 Week", "2 Weeks", "3 Weeks", "4 Weeks", "5 Weeks"];
    expect(classifyField({ label: "When are you available to start?", choice: true }).key).toBe("start_date");
    // 23 days to 1 December: four weeks.
    expect(resolveChoice("start_date", "When are you available to start?", weeks, owner, { now: new Date(2026, 10, 8) })).toBe(3);
    // Once that date has passed, the two weeks' notice.
    expect(resolveChoice("start_date", "When are you available to start?", weeks, owner, { now: new Date(2026, 11, 20) })).toBe(1);
    expect(resolveChoice("start_date", "When are you available to start?", ["Immediately", "Within 30 days", "More than 30 days"], owner, { now: new Date(2026, 11, 20) })).toBe(1);
  });
});
