import { describe, expect, it } from "vitest";
import { ProfileSchema, classifyField, resolveChoice, resolveFor } from "../src";

// UAT 30 Oct 2026 round 4 bugs 1-4 (Ishwarya: U.S. citizen, M.S. only, GPA 3.6).
const her = ProfileSchema.parse({
  basics: { firstName: "Ishwarya", lastName: "Tester", email: "i@example.com", city: "Atlanta", region: "Georgia", country: "United States" },
  education: [{ school: "Georgia Institute of Technology", degree: "Master of Science", field: "Computer Science", startDate: "2024-01", endDate: "2026-05", gpa: "3.6" }],
  eligibility: { authorizedToWork: "yes", needsSponsorship: "no", usCitizen: "yes", over18: "yes", citizenship: "United States" },
});
const key = (label: string, options?: string[]) => classifyField({ label, choice: !!options, options }).key;
const answer = (label: string, options?: string[]) => { const r = resolveFor(key(label, options), label, her); return r.kind === "value" ? r.value : ""; };
const pick = (label: string, options: string[]) => { const i = resolveChoice(key(label, options), label, options, her, {}); return i >= 0 ? options[i] : ""; };

describe("work authorization in another country", () => {
  it.each(["If you are applying for our Stockholm office, are you legally authorized to work in Sweden?", "Are you legally authorized to work in Canada?", "Do you have the right to work in the United Kingdom?"])("answers No: %s", (l) => {
    expect(answer(l, ["Yes", "No"])).toBe("no");
  });
  it("still answers Yes for the United States", () => {
    expect(answer("Are you legally authorized to work in the United States?", ["Yes", "No"])).toBe("yes");
  });
});

describe("citizenship / employment eligibility lists", () => {
  it("picks the U.S. citizen row, not 'Non-citizen allowed to work' (CGS Federal, FormativGroup)", () => {
    const o = ["I am a U.S. Citizen/Permanent Resident also known as Green Card Holder", "Non-citizen allowed to work for ANY employer", "Non-citizen allowed to work for current employer only", "I require sponsorship"];
    expect(pick("What's your citizenship / employment eligibility?", o)).toBe(o[0]);
    const o2 = ["I am a U.S Citizen / Permanent Resident.", "Non-Citizen allowed to work for any employer.", "Non-Citizen allowed to work for current employer only."];
    expect(pick("What's your citizenship / employment eligibility?", o2)).toBe(o2[0]);
  });
  it("picks a plain 'US Citizen' row", () => {
    const o = ["US Citizen", "Permanent Resident", "Work Visa", "Other"];
    expect(pick("What is your US work authorization status?", o)).toBe("US Citizen");
  });
});

describe("GPA by degree level", () => {
  it("fills only the graduate GPA", () => {
    expect(answer("GPA (Graduate)")).toBe("3.6");
    expect(answer("Master's GPA")).toBe("3.6");
    expect(answer("GPA (Undergraduate)")).toBe("");
    expect(answer("What was your undergraduate GPA?")).toBe("");
    expect(answer("GPA (Doctorate)")).toBe("");
    expect(answer("PhD GPA")).toBe("");
  });
  it("fills a plain GPA", () => { expect(answer("GPA")).toBe("3.6"); });
});

describe("country of birth", () => {
  it.each(["What is the Country of your birth?", "Country of Birth", "Place of birth", "Where were you born?"])("is never filled: %s", (l) => {
    expect(key(l)).toBe("restricted");
  });
});

describe("pay: a range stated in the question", () => {
  const withPay = ProfileSchema.parse({ ...her, extras: { salaryMin: 75000, salaryMax: 100000, salaryCurrency: "USD" } });
  it("answers one figure inside the stated range", async () => {
    const { salaryAnswer } = await import("../src");
    expect(salaryAnswer(withPay, "Desired salary (range for this role: $90,000 - $120,000)", false)).toBe("95000");
    expect(salaryAnswer(withPay, "Expected salary. Posted range: $60k-$80k", false)).toBe("77500");
    expect(salaryAnswer(withPay, "Salary expectation ($110,000 - $130,000)", false)).toBe("110000");
  });
  it("falls back to her own range when none is stated", async () => {
    const { salaryAnswer } = await import("../src");
    expect(salaryAnswer(withPay, "Desired salary", false)).toBe("$75,000–$100,000 per year");
  });
});

describe("high school and degree-date fields (Jane Street)", () => {
  it.each(["What year did you graduate high school?", "High School", "Current degree start date", "Current degree end date"])("is never filled from her degree: %s", (l) => {
    expect(key(l)).toBe("restricted");
  });
  it("still treats a real school question as school", () => { expect(key("School")).toBe("school"); });
});

describe("school email", () => {
  it("is not her Gmail", () => {
    expect(key("University Email Address")).toBe("restricted");
    expect(key("Email")).toBe("email");
    expect(key("Email address")).toBe("email");
  });
});
