import { describe, expect, it } from "vitest";
import type { AgentField } from "@kestrel/shared";
import { open, ownerProfile } from "./agent-helpers";

const { vet, describe: describePage, profileView, evidenceFor } = await import("@/lib/agent/harness");
const { postingFacts } = await import("@/lib/agent/context");

/**
 * The model's answers in the format each field takes (owner, 9 Nov 2026: "the outputs are actually filled in the desired
 * format of the fields"): put right where the meaning is plain, refused with what to give where it is not. Labels are the
 * forms' own (UAT 8 Nov 2026 and the agent tests).
 */
const profile = ownerProfile();
const evidence = evidenceFor(JSON.stringify(profileView(profile)), postingFacts(""));
const run = (f: AgentField, value: string | boolean, consent = true) => {
  const call = typeof value === "boolean" ? { id: "c", name: "check", args: { uid: f.uid, checked: value } } : { id: "c", name: "fill", args: { uid: f.uid, value } };
  return vet(call, { fields: new Map([[f.uid, f]]), allowConsent: consent, evidence, held: [] }, { profile, company: "Acme" });
};
const AMOUNT = open("amount", "Please include the amount. (The amount should be a numeric value and greater than 0)", "text");
const START = open("start", "What is your desired start date?", "date_parts");
const WALMART = open("phone", "Please confirm your 10-digit mobile phone number (without the country code) using numeric values only (no dashes, periods, parentheses)", "textarea");
const TRAVEL = open("travel", "What % of travel are you open to?", "text");

describe("refused, with what to give instead", () => {
  it.each<[string, AgentField, string, RegExp]>([
    ["a range in a number box", AMOUNT, "$150,000 - $200,000", /one number, digits only/],
    ["words in a date", START, "next month", /YYYY-MM-DD/],
    ["another phone number", WALMART, "(404) 555-0100", /not the phone number in the candidate's record/],
    ["N/A in an optional box", { ...open("site", "Website", "text"), required: false }, "N/A", /never "N\/A"/],
    ["a made-up Facebook profile", open("fb", "Facebook", "text"), "https://facebook.com/prabhjot", /not in the candidate's record/],
    ["a bare Yes for a percentage", TRAVEL, "Yes", /asks for a thing/],
    ["a bare Yes for an employer", open("emp", "Current employer", "text"), "Yes", /asks for a thing/],
    ["a list's placeholder row", open("sel", "Are you willing to travel?", "select", { options: ["Select One", "Yes", "No"] }), "Select One", /not one of the options/],
    ["a row that is not there", open("sel2", "Preferred office", "select", { options: ["Atlanta", "Austin", "Boston"] }), "Seattle", /closest options are/],
    ["a fill on a tick box", open("tb", "I have read the privacy notice", "checkbox", { consent: true }), "maybe", /use check/],
  ])("%s", (_name, f, value, why) => {
    const v = run(f, value);
    expect(typeof v).toBe("string");
    expect(v).toMatch(why);
  });
});

describe("put in the field's format", () => {
  it.each<[string, AgentField, string, Record<string, unknown>]>([
    ["$150k in a number box", AMOUNT, "$150k", { tool: "fill", value: "150000" }],
    ["150,000 in a number box", AMOUNT, "150,000", { tool: "fill", value: "150000" }],
    ["a written date in a date group", START, "Dec 1, 2026", { tool: "fill", value: "2026-12-01" }],
    ["12/01/2026 in a date group", START, "12/01/2026", { tool: "fill", value: "2026-12-01" }],
    ["the record's phone, formatted, where digits are asked", WALMART, "(470) 631-2844", { tool: "fill", value: "4706312844" }],
    ["N/A in a required Instagram box", open("ig", "Instagram", "text"), "N/A", { tool: "fill", value: "N/A" }],
    ["facebook.com in a required Facebook box", open("fb", "Facebook", "text"), "facebook.com", { tool: "fill", value: "facebook.com" }],
    ["x.com in a required X box", open("x", "X (fka Twitter)", "text"), "x.com", { tool: "fill", value: "x.com" }],
    ["the record's LinkedIn", open("li", "LinkedIn Profile", "text"), "https://www.linkedin.com/in/prabhjot-ahluwalia", { tool: "fill", value: "https://www.linkedin.com/in/prabhjot-ahluwalia" }],
    ["a travel figure", TRAVEL, "Up to 25%", { tool: "fill", value: "Up to 25%" }],
    ["a format the label dictates", open("edu", "Highest degree. Formatted as: College Name; Degree Obtained", "textarea"), "Georgia Institute of Technology; Master of Science", { tool: "fill", value: "Georgia Institute of Technology; Master of Science" }],
    ["I agree in a consent tick box", open("tb", "I have read the privacy notice", "checkbox", { consent: true }), "I agree", { tool: "check", checked: true }],
    ["straight quotes for a curly row", open("q", "Which describes you?", "radio", { options: ["I’m open to relocating", "I’m not"] }), "I'm open to relocating", { tool: "fill", value: "I’m open to relocating" }],
    ["the row a plain Yes starts", open("tr", "Are you willing to travel up to 25% of the time?", "radio", { options: ["Yes, I am willing to travel up to 25%", "No, I am not"] }), "Yes", { tool: "fill", value: "Yes, I am willing to travel up to 25%" }],
    ["several rows, ; between them", open("cg", "Which tools have you used?", "checkbox_group", { options: ["SQL", "Python", "Tableau"] }), "SQL; Python", { tool: "fill", value: "SQL | Python" }],
  ])("%s", (_name, f, value, want) => {
    expect(run(f, value)).toMatchObject(want);
  });

  it("refuses a prefix two rows share", () => {
    expect(run(open("two", "Are you willing to relocate?", "radio", { options: ["Yes, within the US", "Yes, anywhere", "No"] }), "Yes")).toMatch(/not one of the options/);
  });

  it("trims prose to the limit the label states, at a sentence", () => {
    const f = open("why", "Why this role? (max 120 characters)", "textarea");
    const v = run(f, "I have spent five years on payments products. I want to keep doing that work here. It is the work I know best and enjoy.");
    expect(v).toMatchObject({ tool: "fill" });
    expect((v as { value: string }).value.length).toBeLessThanOrEqual(120);
    expect((v as { value: string }).value).toMatch(/\.$/);
  });

  it("tells the model each field's format", () => {
    const text = describePage({ url: "https://x.example/apply", fields: [AMOUNT, START, WALMART, open("li", "LinkedIn Profile", "text")] }, { allowConsent: true, profile });
    expect(text).toContain('"format":"number"');
    expect(text).toContain('"format":"date"');
    expect(text).toContain('"format":"tel"');
    expect(text).toContain('"format":"url"');
  });
});
