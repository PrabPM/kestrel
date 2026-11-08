import { describe, expect, it } from "vitest";
import { ProfileSchema, classifyField, classifySectionField, exportControlRow, matchOption, residenceAnswer, resolveFor, sectionKind, workdayJobPlace } from "../src";

/**
 * Workday runs that stopped on 8 Nov 2026 on questions the owner's record, or their standing consent, settles. The record
 * here is the owner's as far as these questions go.
 */
const owner = ProfileSchema.parse({
  basics: { firstName: "Prabhjot Singh", lastName: "Ahluwalia", email: "owner@example.com", city: "Atlanta", region: "Georgia", country: "United States" },
  eligibility: { usCitizen: "yes", authorizedToWork: "yes", needsSponsorship: "no", holdsClearance: "no", citizenship: "United States" },
  standing: { acknowledge: "yes", relatedToEmployee: "no", governmentEmployee: "no", backgroundCheck: "yes" },
  extras: { noticePeriod: "2 weeks", earliestStart: "2026-12-01" },
});
const key = (label: string, choice = true) => classifyField({ label, choice }).key;

describe("acknowledgements and agreements left open", () => {
  it("reads instructions to tick or agree as acknowledgements (GSK, Travelers)", () => {
    expect(key("Please select the tick box to continue.")).toBe("acknowledgement");
    expect(key("You must AGREE to proceed.")).toBe("acknowledgement");
  });

  it("reads Pennant's I-9 agreement as one, not as a request for a Social Security number", () => {
    expect(key("I agree to submit the Employment Verification Form (I-9) within three business days of employment, providing documentation for identity and eligibility. A valid social security number is required for employment.")).toBe("acknowledgement");
    expect(key("Social Security Number", false)).toBe("restricted");
    expect(key("Please enter your Social Security Number", false)).toBe("restricted");
    expect(key("I agree to provide my Social Security Number below")).toBe("restricted");
  });

  it("takes Barclays' screening notice as the background-check consent only when the sentence that asks is a consent", () => {
    const notice = "If your application is successful Barclays undertakes people screening as part of its recruitment process, these include; criminal records, address verification, academic qualifications, employment dates and references.";
    expect(key(`${notice} Are you happy to proceed on this basis?`)).toBe("background_check");
    expect(key(`${notice} Do you consent to these checks?`)).toBe("background_check");
    expect(key(`${notice} Is there anything you would like to disclose?`)).toBe("restricted");
  });

  it("takes Barclays' screening question as worded on its page, after a dash (8 Nov 2026)", () => {
    const q = "If your application is successful Barclays undertakes people screening as part of its recruitment process, these include; criminal records, address verification, academic qualifications, employment dates and employer references — are you happy to continue with your application?";
    expect(key(q)).toBe("background_check");
    expect(key(q.replace("are you happy to continue with your application?", "do you have anything to disclose?"))).toBe("restricted");
    expect(resolveFor("background_check", q, owner)).toEqual({ kind: "value", value: "yes" });
  });

  it("reads Q2's anti-nepotism question as the one about relatives at the company", () => {
    expect(key("As part of Q2’s employee handbook, all Q2 employees must comply with Anti-Nepotism Policy (shared below). Do you have a family or close personal relationship with any current Q2 employee?")).toBe("employee_relations");
  });
});

describe("questions the record answers", () => {
  it("answers Q2's time from an offer to a start with the notice period", () => {
    const q = "From the point of an offer, how much time would you need before you’re able to start?";
    expect(key(q, false)).toBe("notice_period");
    expect(resolveFor("notice_period", q, owner)).toEqual({ kind: "value", value: "2 weeks" });
  });

  it("answers “Have you ever held a security clearance?” No only on a no to holding one and to government work", () => {
    const q = "Have you ever held a security clearance?";
    expect(key(q)).toBe("clearance");
    expect(resolveFor("clearance", q, owner)).toEqual({ kind: "value", value: "no" });
    expect(resolveFor("clearance", q, ProfileSchema.parse({ ...owner, standing: { ...owner.standing, governmentEmployee: null } })).kind).toBe("empty");
    expect(resolveFor("clearance", q, ProfileSchema.parse({ ...owner, eligibility: { ...owner.eligibility, holdsClearance: "yes" } }))).toEqual({ kind: "value", value: "yes" });
    // Holding one now is still its own question.
    expect(resolveFor("clearance", "Do you currently hold an active security clearance?", owner)).toEqual({ kind: "value", value: "no" });
  });

  it("chooses the U.S. citizen row of an export-control list, for a citizen only, and only that row", () => {
    const q = "For purposes of complying with Federal Export Control laws, please select one of the following:";
    const rows = ["Select One", "U.S. Citizen or U.S. National", "U.S. Lawful Permanent Resident", "Protected Individual (Asylee or Refugee)", "None of the above"];
    expect(key(q)).toBe("restricted");
    expect(exportControlRow(q, rows, owner)).toBe(1);
    expect(exportControlRow(q, rows, ProfileSchema.parse({ ...owner, eligibility: { ...owner.eligibility, usCitizen: "no" } }))).toBe(-1);
    expect(exportControlRow(q, ["Select One", "U.S. Person", "Non-U.S. Person"], owner)).toBe(-1);
    expect(exportControlRow("Are you also a citizen of another country?", rows, owner)).toBe(-1);
  });

  it("knows Travelers' “Not Declaring” as a decline row", () => {
    const rows = ["Asian (United States of America)", "Not Declaring (United States of America)", "White (United States of America)"];
    expect(matchOption("race", "decline", rows)).toBe(1);
  });

  it("does not read “Ethnicity” as a city, nor an equal-opportunity heading as a work-history block (Guidewire)", () => {
    expect(classifySectionField("experience", "Ethnicity")).toBeNull();
    expect(classifySectionField("experience", "City")).toBe("exp_location");
    expect(sectionKind("Equal Employment Opportunity")).toBeNull();
    expect(sectionKind("Work Experience 2")).toBe("experience");
  });
});

describe("where a Workday posting is (F.N.B.)", () => {
  it("is read from its address", () => {
    expect(workdayJobPlace("https://fnbcorp.wd501.myworkdayjobs.com/en-US/FNBCORP/job/Pittsburgh-PA/Senior-Product-Manager---Merchant-Services_2026-01932/apply/applyManually")).toBe("Pittsburgh, PA");
    expect(workdayJobPlace("https://gsk.wd5.myworkdayjobs.com/en-US/GSKCareers/job/USA---Pennsylvania---Philadelphia/Senior-AI-Product-Manager_448765/apply/applyManually")).toBe("USA, Pennsylvania, Philadelphia");
    expect(workdayJobPlace("https://acme.wd1.myworkdayjobs.com/en-US/External/job/Product-Manager_REQ-4691/apply")).toBe("");
    expect(workdayJobPlace("not a url")).toBe("");
  });

  it("settles “Is the position you are applying to within the state of Maryland?” from it", () => {
    const q = "Is the position you are applying to within the state of Maryland?";
    expect(residenceAnswer(q, owner, workdayJobPlace("https://fnbcorp.wd501.myworkdayjobs.com/en-US/FNBCORP/job/Pittsburgh-PA/Senior_2026-01932/apply"))).toBe("no");
    expect(residenceAnswer(q, owner, workdayJobPlace("https://fnbcorp.wd501.myworkdayjobs.com/en-US/FNBCORP/job/Baltimore-MD/Senior_2026-01932/apply"))).toBe("yes");
    expect(residenceAnswer(q, owner, "")).toBeNull();
  });
});
