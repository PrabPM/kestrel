import { describe, expect, it } from "vitest";
import { ProfileSchema, classifyField, matchOption, payPeriod, resolveChoice, resolveFor } from "../src";

// Ishwarya's case, UAT 30 Oct 2026: a U.S. citizen in Atlanta, not employed now (last role an internship that ended).
const her = ProfileSchema.parse({
  basics: { firstName: "Ishwarya", lastName: "Tester", preferredName: "Ishwarya", pronouns: "she/her", email: "i@example.com", city: "Atlanta", region: "Georgia", postalCode: "30068", country: "United States", address: "1 Test Street" },
  experience: [
    { title: "Data & Analytics Intern", company: "Cardinal Health", startDate: "2025-05", endDate: "2025-08" },
    { title: "Data Analytics Intern", company: "UPS Supply Chain Solutions", startDate: "2023-06", endDate: "2023-08" },
  ],
  education: [{ school: "Georgia Institute of Technology", degree: "Master of Science", field: "Computer Science", startDate: "2024-01", endDate: "2026-05" }],
  eligibility: { authorizedToWork: "yes", needsSponsorship: "no", usCitizen: "yes", over18: "yes", citizenship: "United States" },
  standing: { previouslyEmployed: "no", worksOnsite: "yes", referredBy: "NA", backgroundCheck: "yes" },
  extras: { willingToRelocate: "yes", needsRelocationAssistance: "no", salaryMin: 75000, salaryMax: 100000, earliestStart: "2026-11-09" },
  demographics: { gender: "female" },
});

const key = (label: string, options?: string[]) => classifyField({ label, choice: !!options, options }).key;
const answer = (label: string, options?: string[], p = her) => {
  const r = resolveFor(key(label, options), label, p);
  return r.kind === "value" ? r.value : "";
};
const pick = (label: string, options: string[], p = her, jobLocation = "") => {
  const k = key(label, options);
  const i = resolveChoice(k, label, options, p, { jobLocation });
  return i >= 0 ? options[i] : "";
};

describe("sponsorship, read from the question actually asked", () => {
  it("answers the closing question, not the preamble (Aperia)", () => {
    const l = "This position requires candidates to be authorized to work in the US on an ongoing basis without current or future employer sponsorship. Will you now, or in the future, require sponsorship for employment visa status (e.g. H-1B visa status)?";
    expect(key(l, ["Yes", "No"])).toBe("sponsorship");
    expect(answer(l, ["Yes", "No"])).toBe("no");
  });

  it("picks the 'do not require' row over a 'Yes, I hold a visa' row (Realm, Ashby)", () => {
    const o = ["Yes, I currently hold a visa status that would require a transfer to a new employer", "Yes, I will require sponsorship now or in the future", "No, I do not require sponsorship now or in the future"];
    expect(pick("Do you now or in the future require sponsorship for employment visa status to work in the United States?", o)).toBe(o[2]);
  });

  it("reads 'Do you require work authorization?' as the sponsorship question (Octane)", () => {
    expect(key("Do you require work authorization?", ["Yes", "No"])).toBe("sponsorship");
    expect(answer("Do you require work authorization?", ["Yes", "No"])).toBe("no");
  });

  it("answers 'are you on an OPT / EAD / H-1B or other visa?' No for a citizen (Mission Underwriting, Rippling)", () => {
    const l = "Are you currently on an OPT, STEM, EAD Work Authorization or H1-B or any other type of Visa?";
    expect(answer(l, ["Yes", "No"])).toBe("no");
  });

  it("names the country for 'in what countries do you have the right to work?' (Elastic)", () => {
    expect(answer("In what countries do you have the unrestricted right to work?")).toBe("United States");
  });

  it("chooses 'Yes - US Citizen' for a citizen (Koalafi)", () => {
    const o = ["Yes - US Citizen", "Yes - Green Card holder", "Yes - Visa holder", "No - Not authorized to work in the US"];
    expect(pick("Are you legally authorized to work in the United States?", o)).toBe("Yes - US Citizen");
  });

  it("keeps the plain questions as they were", () => {
    expect(answer("Are you legally authorized to work in the United States?", ["Yes", "No"])).toBe("yes");
    expect(answer("Are you authorized to work in the U.S. without sponsorship?", ["Yes", "No"])).toBe("yes");
  });
});

describe("never answered for the candidate", () => {
  it("leaves an AI-use attestation alone (Resonate)", () => {
    // A rule for interviews only is a promise she gives once, as a standing answer (ai_policy, 8 Nov 2026): she has not,
    // so it is still never answered for her.
    expect(key("Resonate strictly prohibits the use of any AI tools, software, or assistance during the interview process. Do you agree?", ["Yes", "No"])).toBe("ai_policy");
    expect(answer("Resonate strictly prohibits the use of any AI tools, software, or assistance during the interview process. Do you agree?", ["Yes", "No"])).toBe("");
    expect(key("Do you agree to follow our AI policy?", ["Yes", "No"])).toBe("restricted");
    // Asking how they use AI is an ordinary question.
    expect(key("Describe a specific tool, script, or automation you've built using AI.")).toBe("custom");
  });

  it("does not fill high-school fields from the degree list (Palantir)", () => {
    expect(key("High School Name")).toBe("restricted");
    expect(key("Year of High School Graduation", ["2018", "2019", "Other"])).toBe("restricted");
    expect(key("School")).toBe("school");
  });
});

describe("current role", () => {
  it("is empty when the latest role has ended (Cardinal Health on every Lever form)", () => {
    expect(answer("Current company")).toBe("");
    expect(answer("Current title")).toBe("");
  });
  it("is the latest role when the form asks for 'current or previous'", () => {
    expect(answer("Current or previous job title")).toBe("Data & Analytics Intern");
    expect(answer("Most recent employer")).toBe("Cardinal Health");
  });
  it("is the role marked current when there is one", () => {
    const p = ProfileSchema.parse({ ...her, experience: [{ title: "Analyst", company: "Acme", startDate: "2026-01", current: true }, ...her.experience] });
    expect(answer("Current company", undefined, p)).toBe("Acme");
  });
});

describe("where the candidate lives", () => {
  it("answers No to 'located in the tri-state area and able to commute to NYC?' for someone in Atlanta (Ro)", () => {
    const l = "Are you located in the tri-state area and able to commute into the NYC office 2x a week?";
    expect(answer(l, ["Yes", "No"])).toBe("no");
    expect(pick(l, ["Yes", "No"], her, "New York, NY")).toBe("No");
    expect(pick("Are you located in Utah? Able to commute?", ["Yes", "No"])).toBe("No");
  });
  it("still answers Yes where the candidate does live, and to plain willingness", () => {
    expect(pick("Are you located in the Atlanta area and able to commute to the office?", ["Yes", "No"])).toBe("Yes");
    expect(answer("Are you willing to work on-site 3 days a week?", ["Yes", "No"])).toBe("yes");
  });
  it("reads 'willing to relocate… Relocation assistance is provided.' as the relocation question (RVO Health)", () => {
    const l = "This position is a hybrid/in-office role. Are you willing to relocate to the posted location if you are not local? Relocation assistance is provided.";
    expect(key(l, ["Yes", "No"])).toBe("relocate");
    expect(answer(l, ["Yes", "No"])).toBe("yes");
    expect(key("Will you require relocation assistance?", ["Yes", "No"])).toBe("relocation_assistance");
  });
});

describe("other people's details are not the candidate's", () => {
  it("does not put her email in the referrer's box (Capco)", () => {
    expect(key("Capco employee email address")).not.toBe("email");
    expect(key("Email")).toBe("email");
  });
  it("leaves 'Referred by' empty when she was not referred (Point72)", () => {
    expect(answer("Referred by")).toBe("");
    expect(answer("Were you referred by a current employee?", ["Yes", "No"])).toBe("no");
  });
  it("does not type No into an employee-ID box (Capital One)", () => {
    expect(key("If yes, please provide your Capital One Employee ID")).not.toBe("previous_employee");
  });
  it("answers 'employed by Deloitte?' from her own employers (SoFi)", () => {
    const l = "Are you currently employed with or have been employed by Deloitte? Deloitte is our external financial auditor and we are required to monitor independence for our audit partner.";
    expect(key(l, ["Yes", "No"])).toBe("previous_employee");
    expect(answer(l, ["Yes", "No"])).toBe("no");
    expect(answer("Have you ever been employed by Cardinal Health?", ["Yes", "No"])).toBe("yes");
  });
});

describe("shapes of question", () => {
  it("fills pronouns, not gender, for 'preferred gender pronouns' (Brex)", () => {
    expect(key("What are your preferred gender pronouns?")).toBe("pronouns");
  });
  it("fills a preferred-name question that goes on to ask for pronunciation (Myriad360)", () => {
    const l = "What is your preferred name/nickname? Please feel free to include phonetic pronunciation";
    expect(key(l)).toBe("preferred_name");
    expect(answer(l)).toBe("Ishwarya");
  });
  it("does not type a salary into 'The compensation is $30 per hour. Does this work for you?' (StepStone)", () => {
    expect(key("The compensation is $30 per hour. Does this work for you?")).not.toBe("salary");
    expect(key("What are your salary expectations?")).toBe("salary");
  });
  it("gives a yearly figure to 'desired salary range/hourly rate' (DLH)", () => {
    expect(payPeriod("What is your desired salary range/hourly rate?")).toBe("year");
    expect(payPeriod("What is your expected hourly rate?")).toBe("hour");
  });
  it("answers a background-check acknowledgement from the profile (Avalere)", () => {
    const l = "I acknowledge and understand that consideration for employment is contingent upon the successful completion of a reference check and a background check. I authorize Avalere Health to investigate my background.";
    expect(key(l, ["Yes", "No"])).toBe("background_check");
    expect(answer(l, ["Yes", "No"])).toBe("yes");
  });
  it("prefers the plain degree row (Capco: 'Accelerated Master's' over 'Master's Degree')", () => {
    const o = ["High School", "Associate's Degree", "Bachelor's Degree", "Accelerated Master's", "Master's Degree", "Doctorate"];
    expect(o[matchOption("degree", "Master of Science", o)]).toBe("Master's Degree");
  });
  it("finds a mailing address with two qualifiers, and composes 'City, State & Zip' (MSBA, Lever)", () => {
    expect(key("Current Mailing Address")).toBe("address");
    expect(answer("City, State & Zip")).toBe("Atlanta, GA 30068");
  });
});

describe("citizenship, only in its plain form", () => {
  it("never answers 'Have you ever renounced your U.S. citizenship?' from 'U.S. citizen: Yes' (Axon)", () => {
    expect(key("Have you ever renounced your United States citizenship?", ["Yes", "No"])).not.toBe("us_citizen");
    expect(answer("Have you ever renounced your United States citizenship?", ["Yes", "No"])).toBe("");
    expect(key("Are you a dual citizen of the United States and another country?", ["Yes", "No"])).not.toBe("us_citizen");
    expect(answer("Are you a U.S. citizen?", ["Yes", "No"])).toBe("yes");
  });
});
