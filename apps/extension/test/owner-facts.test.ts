import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { runAutofill, type FillReport, type ReportItem } from "../src/engine";
import { answers, profile } from "./profile";

/** The owner's statements of 8 Nov 2026 ("no regulatory history, US citizen only"), entered where banks and NGC ask. */
const page = (body: string) => new JSDOM(`<!doctype html><body><form>${body}</form></body>`, { url: "https://santander.wd3.myworkdayjobs.com/en-US/x/job/1/apply/applyManually", pretendToBeVisual: true }).window.document;
const item = (r: FillReport, label: RegExp): ReportItem => {
  const it = r.items.find((i) => label.test(i.label));
  if (!it) throw new Error(`no field matching ${label}; have: ${r.items.map((i) => i.label).join(" | ")}`);
  return it;
};
const yesNo = (id: string, label: string) => `<label for="${id}">${label}</label><select id="${id}" required><option value="">Select One</option><option value="y">Yes</option><option value="n">No</option></select>`;
const BODY = yesNo("reg", "Has the Federal Reserve Bank or any other regulatory agency prohibited you from working at any financial institution?") + yesNo("dual", "Are you also a citizen of another country?");
const owner = { ...profile, eligibility: { ...profile.eligibility, usCitizen: "yes" as const, otherCitizenship: "no" as const }, standing: { ...profile.standing, regulatoryHistory: "no" as const } };
const pick = (doc: Document, id: string) => (doc.getElementById(id) as HTMLSelectElement).value;

describe("the owner's regulatory history and citizenship", () => {
  it("are entered from the profile", async () => {
    const doc = page(BODY);
    const r = await runAutofill({ doc, profile: owner, answers, company: "Santander" });
    expect(item(r, /regulatory agency/)).toMatchObject({ key: "regulatory_history", status: "filled", value: "No" });
    expect(item(r, /another country/)).toMatchObject({ key: "other_citizenship", status: "filled", value: "No" });
    expect([pick(doc, "reg"), pick(doc, "dual")]).toEqual(["n", "n"]);
  });

  it("are left to a candidate whose profile does not say", async () => {
    const doc = page(BODY);
    const r = await runAutofill({ doc, profile, answers, company: "Santander" });
    expect(item(r, /regulatory agency/).status).toBe("needs_you");
    expect(item(r, /another country/).status).toBe("needs_you");
    expect([pick(doc, "reg"), pick(doc, "dual")]).toEqual(["", ""]);
  });
});
