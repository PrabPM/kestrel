import { describe, expect, it } from "vitest";
import { ProfileSchema, classifyField, matchOption, resolveValue } from "../src";

const ASHBY_ORIENTATION = ["Bisexual", "Lesbian", "Gay", "Queer", "Heterosexual", "Other", "I prefer not to answer"];
const AGE = ["Under 30", "30-39", "40-49", "50-59", "60+", "I prefer not to answer"];
const pick = (label: string, options: string[], demographics: Record<string, unknown>) => {
  const p = ProfileSchema.parse({ demographics });
  const key = classifyField({ label, choice: true }).key;
  const r = resolveValue(key, p);
  return r.kind === "value" ? options[matchOption(key, r.value, options)] : undefined;
};

describe("sexual orientation and age bands (Ashby voluntary survey, 30 Oct 2026)", () => {
  it("follows the LGBTQ+ answer when orientation is unset", () => {
    expect(pick("How do you identify your sexual orientation?", ASHBY_ORIENTATION, { lgbtq: "no" })).toBe("Heterosexual");
    expect(pick("How do you identify your sexual orientation?", ASHBY_ORIENTATION, { lgbtq: "decline" })).toBe("I prefer not to answer");
  });
  it("uses an explicit orientation", () => {
    expect(pick("How do you identify your sexual orientation?", ASHBY_ORIENTATION, { orientation: "bisexual", lgbtq: "yes" })).toBe("Bisexual");
  });
  it("picks the band holding the age, or declines", () => {
    expect(pick("What is your current age?", AGE, { age: 34 })).toBe("30-39");
    expect(pick("What is your age range?", AGE, { age: 27 })).toBe("Under 30");
    expect(pick("What is your age range?", AGE, { age: 61 })).toBe("60+");
    expect(pick("What is your current age?", AGE, { gender: "decline" })).toBe("I prefer not to answer");
  });
  it("still treats a yes/no LGBTQ+ question as before", () => {
    expect(pick("Do you identify as LGBTQ+?", ["Yes", "No", "Prefer not to say"], { lgbtq: "no" })).toBe("No");
  });
});

describe("Workday degree rows and yes/no link questions (CSI, 30 Oct 2026)", () => {
  const rows = ["Associates", "Bachelor of Arts (BA)", "Bachelor of Computer Science (BCompSc)", "Bachelor of Engineering (BEng)", "Bachelor of Science (BS)", "Master of Arts (MA)", "Master of Business Administration (MBA)", "Master of Engineering (MEng)", "Master of Science (MS)"];
  it("picks the degree by its own name, then the nearest", () => {
    expect(rows[matchOption("edu_degree", "Master of Science", rows)]).toBe("Master of Science (MS)");
    expect(rows[matchOption("edu_degree", "Bachelor of Technology", rows)]).toBe("Bachelor of Engineering (BEng)");
    expect(rows[matchOption("edu_degree", "Master of Business Administration", rows)]).toBe("Master of Business Administration (MBA)");
  });
  it("answers Yes to 'Do you have a LinkedIn profile?' when the profile has one", () => {
    expect(matchOption("linkedin", "https://www.linkedin.com/in/x/", ["Yes", "No"])).toBe(0);
  });
});

describe("a veteran question that quotes the equal-opportunity statement", () => {
  it("is a veteran question, not one about sexual orientation (Tsys, 30 Oct 2026)", () => {
    const label = "An Armed Forces Service Medal Veteran means a veteran who, while serving on active duty in the U.S. military, participated in a United States military operation. We do not discriminate on the basis of race, color, religion, sex, sexual orientation, gender identity, national origin, disability or protected veteran status.";
    expect(classifyField({ label, choice: true }).key).toBe("veteran");
    expect(classifyField({ label: "Please select your sexual orientation", choice: true }).key).toBe("orientation");
  });
});
