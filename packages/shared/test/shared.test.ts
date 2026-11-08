import { describe, expect, it } from "vitest";
import { ProfileSchema, SENSITIVE_KEYS, isYesNoQuestion, pickLocationOption, resolveChoice, resolveValue } from "../src";
import { MEMORY_AUTO, bestMemoryMatch, classifyByOptions, classifyField, classifySectionField, matchOption, normalizeQuestion, parseYearMonth, questionSimilarity, sectionKind } from "../src";

const key = (label: string, extra: Partial<Parameters<typeof classifyField>[0]> = {}) => classifyField({ label, ...extra }).key;

describe("field taxonomy", () => {
  it("maps everyday labels to profile keys", () => {
    expect(key("First Name *")).toBe("first_name");
    expect(key("Legal Name")).toBe("full_name");
    expect(key("Email Address")).toBe("email");
    expect(key("Mobile phone")).toBe("phone");
    expect(key("Phone Device Type")).toBe("phone_type");
    expect(key("LinkedIn Profile")).toBe("linkedin");
    expect(key("X")).toBe("twitter");
    expect(key("Location (City)")).toBe("city");
    expect(key("What country are you based in?")).toBe("country");
    expect(key("How Did You Hear About Us?")).toBe("how_heard");
    expect(key("Please tell us how you heard about this opportunity.")).toBe("how_heard");
    expect(key("", { name: "urls[GitHub]" })).toBe("github");
  });

  it("puts eligibility questions ahead of words they happen to contain", () => {
    expect(key("Are you legally authorized to work in the United States?")).toBe("work_authorization"); // not "state"
    expect(key("Will you now or in the future require sponsorship for employment visa status (e.g. H-1B)?")).toBe("sponsorship"); // not "visa status"
    expect(key("Are you at least 18 years of age?")).toBe("over_18");
    expect(key("Veteran Status")).toBe("veteran");
    expect(key("Are you Hispanic/Latino?")).toBe("hispanic");
  });

  it("never treats legal, identity or consent questions as fillable", () => {
    for (const q of ["Are you a Singapore citizen?", "Social Security Number", "Date of birth", "Please list any criminal convictions and explain each", "Please confirm that you are not subject to a non-compete agreement"]) {
      expect(key(q, { choice: true }), q).toBe("restricted");
    }
    // Legal questions with one plain meaning have a place in the profile. They are sensitive, and a candidate
    // who has not set an answer has none: nothing is entered, whatever else the profile says.
    const blank = ProfileSchema.parse({ eligibility: { authorizedToWork: "yes", usCitizen: "no" }, demographics: { gender: "female" } });
    for (const [q, want] of [
      ["Have you ever been convicted of a felony?", "conviction"], ["Are you subject to a non-compete or other restrictive covenant?", "non_compete"],
      ["I consider myself a member of the LGBTQ+ community", "lgbtq"], ["Do you hold an active security clearance?", "clearance"],
      ["Are you a U.S. person (citizen, permanent resident, refugee or asylee)?", "us_person"], ["If offered employment, are you willing to submit to a background check?", "background_check"],
      ["Do you have a conflict of interest?", "conflict_of_interest"], ["Do you identify as transgender?", "transgender"], ["Country of citizenship", "citizenship"],
    ] as const) {
      expect(key(q, { choice: true }), q).toBe(want);
      expect(SENSITIVE_KEYS.has(want), q).toBe(true);
      expect(resolveValue(want, blank).kind, q).not.toBe("value");
    }
    // …and one who has set them gets exactly what they set.
    const set = ProfileSchema.parse({ eligibility: { usCitizen: "yes", holdsClearance: "no", citizenship: "United States" }, standing: { nonCompete: "no", backgroundCheck: "yes", conviction: "no", conflictOfInterest: "no" }, demographics: { lgbtq: "decline", transgender: "no" } });
    expect((["us_person", "clearance", "citizenship", "non_compete", "background_check", "conviction", "conflict_of_interest", "lgbtq", "transgender"] as const).map((k) => { const r = resolveValue(k, set); return r.kind === "value" ? r.value : r.kind; }))
      .toEqual(["yes", "no", "United States", "no", "yes", "no", "no", "decline", "no"]);
    // Acknowledgements are their own class: filled only when the profile says Kestrel may.
    for (const q of ["I have read, understand and accept the content of the Privacy Notice", "Acknowledge/Confirm", "I understand that next steps will be sent via email and I have marked the sender address above as safe."]) {
      expect(key(q, { choice: true }), q).toBe("acknowledgement");
    }
  });

  it("tells willingness to obtain a clearance, and to work remotely, apart from their neighbours", () => {
    for (const q of ["Are you willing to obtain a security clearance?", "Are you able to obtain and maintain a U.S. government security clearance?", "Are you eligible for a security clearance?", "Would you be willing to undergo a security clearance investigation?", "Are you eligible for a U.S. personnel security clearance"]) {
      expect(key(q, { choice: true }), q).toBe("clearance_willing");
    }
    for (const q of ["Do you hold an active security clearance?", "What level of security clearance do you currently hold?"]) {
      expect(key(q, { choice: true }), q).not.toBe("clearance_willing");
    }
    for (const q of ["Are you willing to work remotely?", "Are you comfortable working fully remote?", "Are you open to a remote role?"]) {
      expect(key(q, { choice: true }), q).toBe("remote");
    }
    expect(key("Are you able to work from our US office three days per week?", { choice: true })).toBe("onsite");
    expect(key("Which state will you be working remotely from?")).not.toBe("remote");
    const blank = ProfileSchema.parse({});
    expect(resolveValue("clearance_willing", blank).kind).not.toBe("value");
    expect(SENSITIVE_KEYS.has("clearance_willing")).toBe(true);
    const set = ProfileSchema.parse({ eligibility: { clearanceWilling: "yes" }, standing: { worksRemote: "yes" } });
    expect(resolveValue("clearance_willing", set)).toMatchObject({ kind: "value", value: "yes" });
    expect(resolveValue("remote", set)).toMatchObject({ kind: "value", value: "yes" });
    expect(matchOption("remote", "yes", ["Yes", "No"])).toBe(0);
    expect(matchOption("clearance_willing", "yes", ["No", "Yes"])).toBe(1);
    // Muon Space, 8 Nov 2026: a no is the plain row, never "No, but I held one in the past 24 months".
    const muon = ["Yes, I currently hold a SECRET or L Clearance", "Yes, I currently hold a Top Secret or Q Clearance", "Yes, I currently hold a TS/SCI Clearance", "Yes, but I currently hold a US Security Clearance not listed here", "No, but I held a US Security Clearance in the past 24 months", "No, I have no US Security Clearance or it was active longer than two years ago"];
    expect(matchOption("clearance", "no", muon)).toBe(5);
    expect(matchOption("clearance", "yes", muon)).toBe(-1);
  });

  it("leaves employer essays alone even when they mention a profile word", () => {
    expect(key("Why do you want to work at a company that builds tools for schools and universities around the world?")).toBe("custom");
    expect(key("Name Pronunciation | How do you pronounce your name?")).toBe("custom");
    expect(key("How many years of experience do you have with Kubernetes?")).toBe("custom");
  });

  it("reads repeating blocks", () => {
    expect(sectionKind("Work Experience 2")).toBe("experience");
    expect(sectionKind("Education 1")).toBe("education");
    expect(classifySectionField("experience", "I currently work here")).toBe("exp_current");
    expect(classifySectionField("experience", "From")).toBe("exp_start");
    expect(classifySectionField("education", "School or University")).toBe("edu_school");
    expect(classifySectionField("education", "Overall Result (GPA)")).toBe("edu_gpa");
  });

  it("infers a sensitive group from its options only", () => {
    expect(classifyByOptions(["Yes, I have a disability, or have had one in the past", "No, I do not have a disability and have not had one in the past", "I do not want to answer"])).toBe("disability");
    expect(classifyByOptions(["Yes", "No"])).toBeNull();
  });
});

describe("choosing an option", () => {
  it("answers yes/no without being fooled by placeholder rows", () => {
    expect(matchOption("work_authorization", "yes", ["", "Yes", "No"])).toBe(1);
    expect(matchOption("sponsorship", "no", ["Select...", "Yes", "No"].map((o) => (o === "Select..." ? "" : o)))).toBe(2);
    expect(matchOption("work_authorization", "yes", ["Yes, I am authorized", "No, I will need sponsorship"])).toBe(0);
  });

  it("refuses when the form is finer-grained than the saved answer", () => {
    expect(matchOption("race", "asian", ["East Asian", "South Asian", "White", "Prefer not to say"])).toBe(-1);
    expect(matchOption("race", "asian", ["Asian (United States of America)", "White (United States of America)"])).toBe(0);
  });

  it("handles the long veteran and decline wordings", () => {
    const vets = ["I AM NOT A VETERAN", "I IDENTIFY AS ONE OR MORE OF THE CLASSIFICATIONS OF PROTECTED VETERANS LISTED ABOVE", "I IDENTIFY AS A VETERAN, JUST NOT A PROTECTED VETERAN", "I DO NOT WISH TO SELF-IDENTIFY"];
    expect(matchOption("veteran", "no", vets)).toBe(0);
    expect(matchOption("veteran", "decline", vets)).toBe(3);
    expect(matchOption("disability", "decline", ["Yes", "No", "I do not want to answer"])).toBe(2);
  });

  it("maps degrees, states and countries", () => {
    const degrees = ["High School Diploma", "Bachelor's Degree", "Master's Degree", "MBA", "Doctorate (PhD)"];
    expect(matchOption("edu_degree", "Master of Business Administration", degrees)).toBe(3);
    expect(matchOption("edu_degree", "M.S. in Computer Science", degrees)).toBe(2);
    expect(matchOption("state", "CA", ["Arizona", "California", "Colorado"])).toBe(1);
    expect(matchOption("country", "United States", ["Canada", "United States of America"])).toBe(1);
  });
});

describe("answer memory", () => {
  it("treats the employer's name as a placeholder", () => {
    const saved = [{ normalized: normalizeQuestion("Why do you want to work at Stripe?", "Stripe"), answer: "…" }];
    const hit = bestMemoryMatch("Why do you want to work at Palantir?", "Palantir", saved);
    expect(hit?.score).toBe(1);
  });

  it("matches rewordings and rejects different questions", () => {
    const a = normalizeQuestion("Have you previously worked for this company?");
    expect(questionSimilarity(a, normalizeQuestion("Have you previously worked for Acme?", "Acme"))).toBeGreaterThanOrEqual(MEMORY_AUTO);
    expect(questionSimilarity(a, normalizeQuestion("What is your expected salary?"))).toBeLessThan(0.3);
  });
});

describe("dates", () => {
  it("parses stored dates", () => {
    expect(parseYearMonth("2022-03")).toEqual({ year: "2022", month: "03", day: undefined });
    expect(parseYearMonth("2019")).toMatchObject({ year: "2019", month: "" });
    expect(parseYearMonth("03/2021")).toEqual({ year: "2021", month: "03" });
  });
});

describe("standing answers and exercises", () => {
  it("answers U.S. citizenship only, from the profile", () => {
    expect(key("Are you a U.S. citizen?", { choice: true })).toBe("us_citizen");
    expect(key("Are you a citizen of the United States?", { choice: true })).toBe("us_citizen");
    expect(key("Are you a Singapore citizen?", { choice: true })).toBe("restricted");
    expect(matchOption("us_citizen", "yes", ["U.S. Citizen", "Permanent Resident", "H-1B", "Other"])).toBe(0);
  });

  it("recognises the questions every employer asks", () => {
    expect(key("Have you previously been employed at Affirm for any length of time?", { choice: true })).toBe("previous_employee");
    expect(key("Are you able to work from our US office three days per week?", { choice: true })).toBe("onsite");
    expect(key("Yes, Veeva Systems can contact me about future job opportunities for up to 2 years", { choice: true })).toBe("marketing_consent");
    expect(key("From where do you intend to work?")).toBe("location");
    expect(key("Where do you plan on working from (for payroll tax purposes)?", { choice: true })).toBe("location");
    expect(classifyByOptions(["Yes - I consent to receiving text messages", "No - I do not consent to receiving text messages"])).toBe("marketing_consent");
  });

  it("leaves embedded skills exercises to the candidate", () => {
    expect(key("Please follow this link (https://www.db-fiddle.com/f/abc/29) and leverage the data provided to answer the following 3 questions.")).toBe("restricted");
  });
});

describe("hands-off answers", () => {
  it("matches pronouns by the leading pronoun, and declines when asked to", () => {
    const opts = ["He/Him/His", "She/Her/Hers", "They/Them/Theirs", "Prefer not to say"];
    expect(matchOption("pronouns", "he/him", opts)).toBe(0);
    expect(matchOption("pronouns", "she/her", opts)).toBe(1);
    expect(matchOption("pronouns", "decline", opts)).toBe(3);
    expect(matchOption("pronouns", "decline", ["He/Him", "She/Her"])).toBe(-1);
  });

  it("picks the affirmative option for an acknowledgement and never the refusal", () => {
    expect(matchOption("acknowledgement", "yes", ["Yes, I consent", "No, I do not consent"])).toBe(0);
    expect(matchOption("acknowledgement", "yes", ["I do not agree", "I agree"])).toBe(1);
    expect(matchOption("acknowledgement", "yes", ["Maybe", "Later"])).toBe(-1);
  });

  it("declines self-identification wherever a decline option exists", () => {
    expect(matchOption("gender", "decline", ["Male", "Female", "Decline to self-identify"])).toBe(2);
    expect(matchOption("veteran", "decline", ["I am a veteran", "I am not a veteran", "Decline to self-identify"])).toBe(2);
    expect(matchOption("race", "decline", ["Asian", "White", "I don't wish to answer"])).toBe(2);
  });
});

describe("based here, or relocating?", () => {
  const atlanta = ProfileSchema.parse({ basics: { city: "Atlanta", region: "Georgia" }, extras: { willingToRelocate: "yes" } });
  const harvey = ["Yes, I’m based in this location and able to work from the office 3 days per week", "No, I’m not based in this location but willing to relocate", "No, I’m only able to work remotely", "Other (optional context)"];
  const ramp = ["No | Would prefer to work remotely", "Yes | Able to relocate to the NYC area upon offer acceptance and comfortable being in the office at least 3 days/week", "Yes | Currently located in the broader NYC area and comfortable being in the office at least 3 days/week"];

  it("picks the relocation option for someone who lives elsewhere and will move, whatever word it opens with", () => {
    expect(pickLocationOption("Are you currently based in the listed location?", harvey, atlanta, "New York, New York, USA")).toBe(1);
    expect(pickLocationOption("Are you comfortable working in-person at the office (New York City)?", ramp, atlanta)).toBe(1);
  });

  it("picks the based-here option when the job is where they live", () => {
    expect(pickLocationOption("Are you currently based in the listed location?", harvey, atlanta, "Atlanta, Georgia, USA")).toBe(0);
  });

  it("does not choose for someone who has not said they would move", () => {
    const staying = ProfileSchema.parse({ basics: { city: "Atlanta", region: "Georgia" } });
    expect(pickLocationOption("Are you currently based in the listed location?", harvey, staying, "New York")).toBe(-1);
  });

  it("keeps one-box name fields whole", () => {
    expect(classifyField({ label: "Legal First and Last Name" }).key).toBe("full_name");
    expect(classifyField({ label: "Preferred Last Name" }).key).toBe("last_name");
  });
});

describe("phone country code", () => {
  it("is its own field, not a phone number or a country", () => {
    expect(classifyField({ label: "Country Phone Code", choice: true }).key).toBe("phone_country");
    expect(classifyField({ label: "Country dialing code", choice: true }).key).toBe("phone_country");
    expect(classifyField({ label: "Mobile Phone Number" }).key).toBe("phone");
    expect(classifyField({ label: "Country", choice: true }).key).toBe("country");
  });

  it("picks the candidate's country however the list is written", () => {
    expect(matchOption("phone_country", "United States", ["Canada (+1)", "India (+91)", "United Kingdom (+44)", "United States of America (+1)"])).toBe(3);
    expect(matchOption("phone_country", "United States", ["+1 CA", "+1 US", "+44 GB"])).toBe(1);
    expect(matchOption("phone_country", "Canada", ["US +1", "CA +1"])).toBe(1);
    expect(matchOption("phone_country", "India", ["+1", "+44", "+91"])).toBe(2);
  });

  it("refuses when a shared prefix does not say which country", () => {
    expect(matchOption("phone_country", "United States", ["+1 (NANP)", "+1 Caribbean"])).toBe(-1);
    expect(matchOption("phone_country", "Atlantis", ["+1 US", "+44 GB"])).toBe(-1);
  });
});

describe("labels that look like something else", () => {
  it("reads 'Confirm Email Address' as an email field", () => {
    expect(classifyField({ label: "Confirm Email Address" }).key).toBe("email");
    expect(classifyField({ label: "Confirm that the information above is accurate" }).key).toBe("acknowledgement");
  });

  it("knows the block-level spellings some forms use", () => {
    expect(classifySectionField("education", "G.P.A.")).toBe("edu_gpa");
    expect(classifySectionField("experience", "Current Job")).toBe("exp_current");
    expect(classifySectionField("experience", "Position Title")).toBe("exp_title");
    expect(classifySectionField("experience", "Employer Name")).toBe("exp_company");
  });
});

describe("questions SuccessFactors asks its own way", () => {
  it("reads them correctly", () => {
    expect(classifyField({ label: "Are you 18 years or older?", choice: true }).key).toBe("over_18");
    expect(classifyField({ label: "Country/Region of Residence:", choice: true }).key).toBe("country");
    expect(classifyField({ label: "State/Province/Canton" }).key).toBe("state");
  });
});

describe("choosing a country", () => {
  it("prefers the country over a longer name that starts the same way", () => {
    expect(matchOption("country", "United States", ["United Kingdom", "United States Minor Outlying Islands", "United States"])).toBe(2);
    expect(matchOption("country", "United States", ["United States Minor Outlying Islands", "United States (US)"])).toBe(1);
    expect(matchOption("country", "USA", ["Uganda", "United States of America"])).toBe(1);
  });
});

describe("signatures", () => {
  it("tells a signature from the date beside it", () => {
    expect(classifyField({ label: "Candidate eSignature" }).key).toBe("acknowledgement");
    expect(classifyField({ label: "Candidate eSignature Date" }).key).toBe("today");
    expect(classifyField({ label: "Date" }).key).toBe("today");
  });
});

describe("a list's empty row", () => {
  it("is never taken for an answer", () => {
    const veteran = ["No Selection", "I do not wish to answer", "I identify as one or more of the classifications of protected veteran listed", "No, I am not a protected Veteran"];
    expect(matchOption("veteran", "no", veteran)).toBe(3);
    expect(matchOption("veteran", "decline", veteran)).toBe(1);
    expect(matchOption("hispanic", "no", ["No Selection", "Hispanic or Latino", "I do not wish to provide this information", "Not Hispanic or Latino"])).toBe(3);
    expect(matchOption("custom", "no", ["-- Select --", "Yes", "No"])).toBe(2);
    expect(matchOption("custom", "no", ["No Selection", "Yes"])).toBe(-1);
  });
});

describe("where the candidate heard of the job", () => {
  it("matches the same source under another name", () => {
    expect(matchOption("how_heard", "Company careers page", ["Online Job Board", "Company Website", "Friend or Family Member", "Current Employee", "Other"])).toBe(1);
    expect(matchOption("how_heard", "Company careers page", ["Agency", "Career Site", "Job Board"])).toBe(1);
    expect(matchOption("how_heard", "LinkedIn", ["Indeed", "LinkedIn Job Posting", "Other"])).toBe(1);
  });

  it("takes the row that names the employer for 'the company's careers page'", () => {
    const rows = ["AI Residency Program", "NVIDIA.COM", "Udacity"];
    expect(matchOption("how_heard", "Company careers page", rows, { employer: "2100 NVIDIA USA nvidia" })).toBe(1);
    expect(matchOption("how_heard", "Company careers page", rows)).toBe(-1);
    expect(matchOption("how_heard", "LinkedIn", rows, { employer: "NVIDIA" })).toBe(-1);
  });

  it("asks when the list is finer than the saved answer, or has nothing like it", () => {
    expect(matchOption("how_heard", "Referral", ["Employee Referral", "Friend or Family Member", "Job Board"])).toBe(-1);
    expect(matchOption("how_heard", "Company careers page", ["Radio", "Newspaper", "Billboard"])).toBe(-1);
  });
});

describe("questions the smaller systems ask their own way", () => {
  it("reads a text-message permission as a contact preference", () => {
    expect(classifyField({ label: "We may use SMS during the hiring process. Do you give us permission to text you?", choice: true }).key).toBe("marketing_consent");
    expect(classifyField({ label: "Teamtailor can use my phone number for recruiting-related communication via SMS.", choice: true }).key).toBe("marketing_consent");
  });

  it("reads 'Available from' as the start date", () => {
    expect(key("Available from")).toBe("start_date");
    expect(key("Available from home?")).not.toBe("start_date");
  });

  it("does not take a question about the current role for its title", () => {
    expect(classifyField({ label: "How are you using AI in your current role?", choice: true }).key).toBe("custom");
    expect(key("Current role")).toBe("current_title");
    expect(key("Most recent job title")).toBe("current_title");
  });
});

describe("phone type", () => {
  it("finds the mobile row whatever the form calls it", () => {
    expect(matchOption("phone_type", "Mobile", ["Select One", "Home", "Home Cellular"])).toBe(2);
    expect(matchOption("phone_type", "Mobile", ["Landline", "Mobile", "Fax"])).toBe(1);
    expect(matchOption("phone_type", "Mobile", ["Home", "Home Cellular", "Work", "Work Cellular"])).toBe(1);
    expect(matchOption("phone_type", "Mobile", ["Home", "Work"])).toBe(-1);
  });
});

describe("degrees", () => {
  const rows = ["Select One", "BTECH", "MTECH", "Associates", "PhD", "MBA", "Masters", "Juris Doctor", "High School", "Doctorate", "Bachelors"];
  it("keeps a master's degree apart from an MBA", () => {
    expect(matchOption("edu_degree", "Master of Science", rows)).toBe(6);
    expect(matchOption("edu_degree", "Master of Business Administration", rows)).toBe(5);
    expect(matchOption("edu_degree", "Bachelor of Science", rows)).toBe(10);
    expect(matchOption("edu_degree", "Master of Science", ["Select One", "MBA", "PhD"])).toBe(-1);
  });
});

describe("sponsorship asked without the word", () => {
  it("is never read as 'are you authorized to work?'", () => {
    const k = (label: string) => classifyField({ label, choice: true }).key;
    expect(k("Will you require employer support to obtain or maintain authorization to work in the country where this position is located?")).toBe("sponsorship");
    expect(k("Will you now or in the future need assistance with a work visa?")).toBe("sponsorship");
    expect(k("Do you need the company's help to maintain your work authorization?")).toBe("sponsorship");
    expect(k("Are you legally authorized to work in the country where this position is located?")).toBe("work_authorization");
    expect(k("Do you have the right to work in the UK?")).toBe("work_authorization");
  });
});

describe("questions answered from what a list offers", () => {
  const citizen = ProfileSchema.parse({ basics: { city: "San Francisco", region: "California", country: "United States" }, eligibility: { authorizedToWork: "yes", needsSponsorship: "no", usCitizen: "yes" }, standing: { worksOnsite: "yes" }, extras: { willingToRelocate: "yes", noticePeriod: "2 weeks", howHeard: "Company careers page" } });
  const visa = ProfileSchema.parse({ basics: { country: "United States" }, eligibility: { authorizedToWork: "yes", needsSponsorship: "yes" } });
  const noCitizenship = ProfileSchema.parse({ basics: { country: "United States" }, eligibility: { authorizedToWork: "yes", needsSponsorship: "no" } });

  it("tells a yes-or-no question from one that asks for a place, a school or an address", () => {
    for (const q of ["In the past 5 years, have you been employed by any government body (federal, state or local)?", "Do you need a Work VISA to work in the country where this job is located?", "To your knowledge, were you referred to this position by a senior leader at a client school?", "Are you able to work from our offices in Redwood City three days a week?"]) {
      expect(isYesNoQuestion(q), q).toBe(true);
      expect(["state", "country", "school", "city"], q).not.toContain(classifyField({ label: q, choice: true }).key);
    }
    expect(classifyField({ label: "Do you need a Work VISA to work in the country where this job is located?", choice: true }).key).toBe("sponsorship");
    expect(classifyField({ label: "Are you able to work from our offices in Redwood City three days a week?", choice: true }).key).toBe("onsite");
    // The same words asked as "which…" are the profile's own fields.
    expect(classifyField({ label: "Which country do you currently reside in?", choice: true }).key).toBe("country");
    expect(classifyField({ label: "Which state or province do you currently live in?", choice: true }).key).toBe("state");
    // What the control offers settles it where the wording does not.
    expect(classifyField({ label: "In which country do you currently work?", choice: true, options: ["Afghanistan", "Albania", "Algeria", "United States"] }).key).toBe("country");
    expect(classifyField({ label: "Are you currently employed by a client, partner, or competitor of Addepar?", choice: true, options: ["Yes", "No", "Not sure"] }).key).not.toBe("previous_employee");
  });

  it("picks the one work-authorization row that is true of the candidate, and none when two could be", () => {
    const q = "Are you legally authorised to work full-time in the country where this job is based?";
    expect(resolveChoice("work_authorization", q, ["Yes, no restriction.", "Yes, but I will need sponsorship in the future.", "No, I need sponsorship now."], citizen)).toBe(0);
    expect(resolveChoice("work_authorization", "Work Authorization", ["I am authorized to work for any employer in the country in which this position is based.", "I require, or in the future will require, Waymo's sponsorship to obtain work authorization (e.g. H-1B, TN, etc.)"], citizen)).toBe(0);
    expect(resolveChoice("work_authorization", "U.S. Work Authorization Status", ["Can work for any employer", "Can work for current employer", "Seeking work authorization"], citizen)).toBe(0);
    expect(resolveChoice("work_authorization", "Are you eligible to work in the United States or Germany?", ["Yes, eligible to work in the US", "Yes, eligible to work in Germany", "Yes, eligible to work in both countries", "No, I will need sponsorship", "Doesn't apply - I'm applying from outside of the US to work remotely"], citizen)).toBe(0);
    expect(resolveChoice("work_authorization", "What countries are you legally authorized to work in without restriction?", ["Canada", "United States", "Canada & the United States", "Another country not listed"], citizen)).toBe(1);
    expect(resolveChoice("sponsorship", "Do you now or in the future require visa sponsorship to continue working in the United States or Germany?", ["I am eligible to work and won't need sponsorship", "Yes, will need sponsorship in the US", "Yes, will need sponsorship in Germany", "Doesn't apply - I'm applying from outside of the US to work remotely"], citizen)).toBe(0);
    // "Citizen or permanent resident" is only for someone who said they are a citizen, applying where they are one.
    const rows = ["Citizen or permanent resident where this role is listed", "Citizen of a country with an unlimited right to work where this role is listed", "Valid visa with permission to work with any employer where this role is listed", "I do not currently have the right to work"];
    expect(resolveChoice("work_authorization", "What is the source of your right to work where this role is listed?", rows, noCitizenship)).toBe(-1);
    // A status in another country, or a candidate whose story is finer than yes and no, is asked.
    expect(resolveChoice("work_authorization", "What is your current work authorization status in Germany?", ["I am an EU/EEA or German citizen (no work permit required)", "I hold a valid, unrestricted residence permit or Blue Card", "I hold a work permit tied to my current employer (transfer required)"], citizen)).toBe(-1);
    expect(resolveChoice("work_authorization", q, ["Yes, no restriction.", "Yes, but I will need sponsorship in the future.", "No, I need sponsorship now."], visa)).toBe(-1);
  });

  it("answers where the candidate is, and whether they will move, from the profile", () => {
    expect(resolveChoice("location", "Are you based in US or Canada?", ["Yes", "No"], citizen)).toBe(0);
    expect(resolveChoice("location", "Are you currently based in Germany?", ["Yes", "No"], citizen)).toBe(1);
    expect(resolveChoice("location", "Are you based in Montreal?", ["Yes", "No"], citizen)).toBe(-1);
    expect(resolveChoice("relocate", "Are you willing to relocate to Munich?", ["Yes", "No", "I already live in the Munich area"], citizen)).toBe(0);
    expect(resolveChoice("relocate", "Are you willing to relocate to San Francisco?", ["Yes", "No", "I already live in the San Francisco area"], citizen)).toBe(2);
    expect(resolveChoice("relocate", "Do you currently live in, or plan to relocate to, the specified location?", ["Yes, I live here", "Yes, I plan to relocate", "No"], citizen, { jobLocation: "New York, NY" })).toBe(1);
    expect(resolveChoice("onsite", "Are you able to be in the office 3 days per week?", ["Yes", "No", "Yes but I may require flexibility"], citizen)).toBe(0);
  });

  it("matches a notice period to the range that holds it, a state to its row, and a source to the employer's own site", () => {
    expect(matchOption("notice_period", "2 weeks", ["0 to 1 month", "2 months", "3+ months"])).toBe(0);
    expect(matchOption("notice_period", "2 weeks", ["Immediate Joiner", "Within 30 days", "30 - 60 Days", "60 - 90 Days"])).toBe(1);
    expect(matchOption("state", "California", ["(US) California"])).toBe(0);
    expect(matchOption("state", "California", ["US - California (San Francisco Metro)", "US - California (San Francisco Non-Metro)"])).toBe(-1);
    expect(matchOption("how_heard", "Company careers page", ["Agency or Non-Fluidstack Recruiter", "Fluidstack Recruiter", "Fluidstack Website", "Job Board (Indeed, Glassdoor, etc.)", "LinkedIn", "Other"], { employer: "Fluidstack" })).toBe(2);
    expect(matchOption("how_heard", "Company careers page", ["NoFluffJobs", "LinkedIn", "Conference", "Company carreer page", "Search engine"])).toBe(3);
    expect(matchOption("how_heard", "Company careers page", ["Zoox Ads / Social Media", "LinkedIn", "Recruiter Outreach", "Employee Referral", "Other"])).toBe(4);
    expect(matchOption("work_authorization", "yes", ["Yes", "No", "Complicated - would want to discuss."])).toBe(0);
  });

  it("never reads a plain Yes or No as a statement: under 'do you need sponsorship?' they mean the opposite", () => {
    for (const k of ["sponsorship", "work_authorization"] as const) {
      expect(resolveChoice(k, "Will you now or in the future require sponsorship for employment visa status?", ["Yes", "No"], citizen)).toBe(-1);
      expect(resolveChoice(k, "Are you legally authorized to work in the United States?", ["Yes", "No", "Not sure"], citizen)).toBe(-1);
    }
    expect(matchOption("sponsorship", "no", ["Yes", "No"])).toBe(1);
    expect(matchOption("work_authorization", "yes", ["Yes", "No"])).toBe(0);
    expect(classifyField({ label: "Please confirm your work authorization status. If “Other,” please provide details.", choice: true }).key).not.toBe("acknowledgement");
    expect(classifyField({ label: "Please confirm you've reviewed the salary information in the job posting.", choice: true }).key).toBe("acknowledgement");
  });
});

describe("the same field asked in other words", () => {
  it("reads them as the profile's own", () => {
    const key = (label: string, choice = false) => classifyField({ label, choice }).key;
    expect(key("Zipcode")).toBe("postal_code");
    expect(key("Post Code")).toBe("postal_code");
    expect(key("What is the first line of your address?")).toBe("address");
    expect(key("Please provide the name of your current (or most recent) company")).toBe("current_company");
    expect(key("Where did you first hear about this job?", true)).toBe("how_heard");
    expect(key("When is the earliest you would want to start working with us?")).toBe("start_date");
    expect(key("For this job, you will need to be 18 years of age. Do you meet this requirement?", true)).toBe("over_18");
    expect(key("It's ok to text me updates on my application.", true)).toBe("marketing_consent");
    expect(key("Are you able to commit to being onsite 2 days per week at our headquarters in Charlestown, MA?", true)).toBe("onsite");
    expect(key("This role requires being onsite 4 days per week (Tuesday–Friday). Are you comfortable with this?", true)).toBe("onsite");
  });
});
