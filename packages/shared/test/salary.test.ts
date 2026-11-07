import { describe, expect, it } from "vitest";
import { ProfileSchema, emptyProfile, payPeriod, resolveValue, salaryAnswer, salaryOption, salaryRange } from "../src";

const withPay = (extras: Record<string, unknown>) => ProfileSchema.parse({ ...emptyProfile(), extras: { ...emptyProfile().extras, ...extras } });
const range = withPay({ salaryMin: 150000, salaryMax: 200000 });

describe("pay expectations", () => {
  it("reads the range, or the old free-text field", () => {
    expect(salaryRange(range)).toEqual({ min: 150000, max: 200000, currency: "USD" });
    expect(salaryRange(withPay({ salaryExpectation: "150-200K" }))).toEqual({ min: 150000, max: 200000, currency: "USD" });
    expect(salaryRange(withPay({ salaryExpectation: "$190,000" }))).toEqual({ min: 190000, max: 190000, currency: "USD" });
    expect(salaryRange(withPay({ salaryExpectation: "" }))).toBeNull();
    expect(resolveValue("salary", range)).toEqual({ kind: "value", value: "150000-200000" });
  });

  it("answers in the period the question asks for", () => {
    expect(payPeriod("What is your gross salary expectation in USD per month?")).toBe("month");
    expect(payPeriod("Desired hourly rate")).toBe("hour");
    expect(payPeriod("What are your salary expectations?")).toBe("year");
    expect(salaryAnswer(range, "What are your salary expectations?", false)).toBe("$150,000–$200,000 per year");
    expect(salaryAnswer(range, "What is your gross salary expectation in USD per month?", false)).toBe("$12,500–$16,700 per month");
    expect(salaryAnswer(range, "Desired salary", true)).toBe("175000");
    expect(salaryAnswer(range, "Expected monthly salary", true)).toBe("14600");
    expect(salaryAnswer(withPay({ salaryExpectation: "190000" }), "Desired salary", false)).toBe("190000");
  });

  it("leaves a question in another currency to the candidate", () => {
    expect(salaryAnswer(range, "Expected salary in PHP per month", false)).toBeNull();
    expect(salaryAnswer(range, "Expected CTC (INR)", false)).toBeNull();
    expect(salaryAnswer(range, "Expected salary (Canadian dollars)", false)).toBeNull();
  });

  it("picks the band that holds the middle of the range", () => {
    const bands = ["Select…", "Under $100,000", "$100,000 - $149,999", "$150,000 - $174,999", "$175,000 - $199,999", "$200,000+"];
    expect(bands[salaryOption(range, "Desired base salary", bands)]).toBe("$175,000 - $199,999");
    expect(bands[salaryOption(withPay({ salaryMin: 90000, salaryMax: 95000 }), "Desired base salary", bands)]).toBe("Under $100,000");
    expect(salaryOption(range, "Desired base salary", ["150k-200k", "200k+"])).toBe(0);
  });
});
