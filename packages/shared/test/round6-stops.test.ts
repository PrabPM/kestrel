import { describe, expect, it } from "vitest";
import { classifySectionField, questionCurrency, sectionKind } from "../src";

describe("blocks of a form (Acxiom, 8 Nov 2026)", () => {
  it("never takes a self-identification block for work history", () => {
    for (const h of ["Equal Employment Opportunity", "EEO", "Voluntary Self-Identification", "Voluntary Disclosures", "Diversity information"]) expect(sectionKind(h)).toBeNull();
    expect(sectionKind("Employment History")).toBe("experience");
    expect(sectionKind("Work Experience 2")).toBe("experience");
  });

  it("reads a block's fields by whole words", () => {
    expect(classifySectionField("experience", "Select your ethnicity:")).toBeNull();
    expect(classifySectionField("experience", "Gender")).toBeNull();
    expect(classifySectionField("experience", "City")).toBe("exp_location");
    expect(classifySectionField("experience", "End Date")).toBe("exp_end");
    expect(classifySectionField("experience", "Date ended")).toBe("exp_end");
    expect(classifySectionField("experience", "To")).toBe("exp_end");
    expect(classifySectionField("experience", "Start Date")).toBe("exp_start");
    expect(classifySectionField("education", "End Date")).toBe("edu_end");
    expect(classifySectionField("education", "Year of graduation")).toBe("edu_end");
  });
});

describe("the currency a row names (NCR, 8 Nov 2026)", () => {
  it("reads US$ as US dollars, not Singapore's", () => {
    expect(questionCurrency("US Dollar (US$)")).toBe("USD");
    expect(questionCurrency("Canadian Dollar (C$)")).toBe("CAD");
    expect(questionCurrency("Australian Dollar (A$)")).toBe("AUD");
    expect(questionCurrency("Singapore Dollar (S$)")).toBe("SGD");
    expect(questionCurrency("S$ 5,000 per month")).toBe("SGD");
    expect(questionCurrency("Euro (€)")).toBe("EUR");
  });
});
