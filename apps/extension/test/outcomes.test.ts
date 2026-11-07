import { describe, expect, it } from "vitest";
import { keyOf, senderDomain, verdicts } from "../src/outcomes";

const m = (id: string, from: string, subject: string, text: string) => ({ id, from, subject, text, html: "", receivedAt: Date.parse("2026-10-20") });

describe("employers' replies, read in the browser", () => {
  it("sends Kestrel the verdict and nothing of the email itself", async () => {
    const out = await verdicts([
      m("g1", "Stripe Recruiting <no-reply@us.greenhouse-mail.io>", "Your application to Stripe – confidential", "Dear Prabhjot, we have decided to move forward with other candidates for the Senior Product Manager role."),
      m("g2", "Mom <mom@example.com>", "Dinner", "Call me back"),
      m("g3", "Jane <jane@plaid.com>", "Plaid next steps", "I'd like to invite you to a phone interview. https://calendly.com/x"),
    ], [{ id: "app-stripe", company: "Stripe", title: "Senior Product Manager" }, { id: "app-plaid", company: "Plaid", title: "PM" }]);
    expect(out.map((v) => [v.ref, v.kind, v.sender])).toEqual([["app-stripe", "rejection", "us.greenhouse-mail.io"], ["app-plaid", "interview", "plaid.com"]]);
    const wire = JSON.stringify(out);
    expect(wire).not.toMatch(/Prabhjot|confidential|Dear|calendly|jane@|g1|g3/);
    expect(out[0].key).toBe(await keyOf("g1"));
    expect(out[0].key).toMatch(/^[0-9a-f]{24}$/);
  });

  it("ignores mail the candidate forwarded by hand, such as their own HR mail sent to themselves", async () => {
    const out = await verdicts([
      m("f1", "Prabhjot Singh Ahluwalia <me@work.example>", "Fwd: New Hire Documents & Reminders", "---------- Forwarded message --------- Please find your offer letter attached and complete the forms."),
      m("f2", "Recruiting <jobs@acme.io>", "FW: Your application", "We have decided to move forward with other candidates."),
      m("f3", "Recruiting <jobs@acme.io>", "Your application to Acme", "We have decided to move forward with other candidates."),
    ], [{ id: "app-acme", company: "Acme", title: "PM" }]);
    expect(out.map((v) => [v.ref, v.kind])).toEqual([["app-acme", "rejection"]]);
  });

  it("keeps only the domain of a sender", () => {
    expect(senderDomain("Jane Doe <jane@plaid.com>")).toBe("plaid.com");
    expect(senderDomain("jobs@Acme.io")).toBe("acme.io");
  });
});
