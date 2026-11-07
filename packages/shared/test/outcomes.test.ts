import { describe, expect, it } from "vitest";
import { classifyMail, matchApplication, type AppRef } from "../src/outcomes";

const mail = (from: string, subject: string, text: string) => ({ from, subject, text, receivedAt: Date.parse("2026-10-20") });

describe("what an employer's email says", () => {
  const cases: Array<[string, ReturnType<typeof mail>, string | null]> = [
    ["a plain rejection", mail("Stripe Recruiting <no-reply@us.greenhouse-mail.io>", "Your application to Stripe", "Hi Prabhjot,\n\nThank you for applying to the Senior Product Manager, Payments role. After careful consideration, we have decided to move forward with other candidates whose experience more closely matches our needs."), "rejection"],
    ["a Workday rejection", mail("NVIDIA <nvidia@myworkday.com>", "Update on your application", "Thank you for your interest in NVIDIA. Unfortunately, we will not be moving forward with your application at this time."), "rejection"],
    ["a recruiter invite with a scheduling link", mail("Jane Doe <jane@plaid.com>", "Plaid - next steps", "Thanks for applying! I'd love to set up a 30 minute call. Please pick a time here: https://calendly.com/jane-plaid/30min"), "interview"],
    ["an interview invite", mail("Ramp Talent <talent@ramp.com>", "Interview invitation", "We would like to invite you to a video interview with the hiring manager for the Product Manager role."), "interview"],
    ["an assessment", mail("Coinbase <no-reply@hackerrank.com>", "Coinbase invited you to a HackerRank test", "You have been invited to complete an online assessment for Product Manager."), "assessment"],
    ["an offer", mail("Brex People <people@brex.com>", "Your offer", "We are thrilled to extend you an offer to join Brex as Senior Product Manager. Your offer letter is attached."), "offer"],
    ["a confirmation", mail("Acme Careers <careers@acme.com>", "Application received", "Thank you for applying to Acme. We have received your application and will review it shortly."), "received"],
    ["a job alert", mail("LinkedIn <jobalerts-noreply@linkedin.com>", "30 new jobs for product manager", "Jobs you may be interested in: Product Manager at Stripe. Apply now and schedule an interview."), null],
    ["a verification code", mail("Oracle <no-reply@oracle.com>", "Verify your email", "Your one-time passcode is 123456. Thank you for your application."), null],
    ["a rejection quoting an old invite", mail("x <x@acme.com>", "Re: interview", "We regret to inform you that we have filled the role.\n\nOn Mon, Oct 5, 2026 at 9:00 AM Jane wrote:\n> We would like to invite you to an interview"), "rejection"],
  ];
  for (const [name, m, kind] of cases) it(name, () => expect(classifyMail(m)?.kind ?? null).toBe(kind));
});

describe("which application it is about", () => {
  const apps: AppRef[] = [
    { id: "stripe-pm", company: "Stripe, Inc.", title: "Senior Product Manager, Payments", host: "boards.greenhouse.io", appliedAt: Date.parse("2026-10-01") },
    { id: "stripe-tpm", company: "Stripe", title: "Technical Program Manager", appliedAt: Date.parse("2026-10-02") },
    { id: "nvidia", company: "NVIDIA", title: "Product Manager, AI Platform", host: "nvidia.wd5.myworkdayjobs.com", appliedAt: Date.parse("2026-10-03") },
    { id: "plaid", company: "Plaid", title: "Product Manager", appliedAt: Date.parse("2026-10-04") },
    { id: "later", company: "Ramp", title: "PM", appliedAt: Date.parse("2026-11-01") },
  ];
  it("by the company in the sender's name, and the role among two at that company", () => {
    expect(matchApplication(mail("Stripe Recruiting <no-reply@us.greenhouse-mail.io>", "Your application", "About the Senior Product Manager, Payments role at Stripe"), apps)?.id).toBe("stripe-pm");
    expect(matchApplication(mail("Stripe Recruiting <no-reply@us.greenhouse-mail.io>", "Your application", "About the Technical Program Manager role"), apps)?.id).toBe("stripe-tpm");
  });
  it("by the sender's domain, or the Workday tenant", () => {
    expect(matchApplication(mail("Jane <jane@plaid.com>", "Next steps", "Let's talk"), apps)?.id).toBe("plaid");
    expect(matchApplication(mail("Careers <nvidia@myworkday.com>", "Update", "Thank you for applying"), apps)?.id).toBe("nvidia");
  });
  it("not when nothing names the employer, nor before the application was sent", () => {
    expect(matchApplication(mail("Recruiter <r@agency.com>", "An opportunity", "A great role at a fintech"), apps)).toBeNull();
    expect(matchApplication(mail("Ramp <talent@ramp.com>", "Interview", "Ramp would like to talk"), apps)).toBeNull();
  });
  it("does not take a short name inside another word", () => {
    expect(matchApplication(mail("x <x@example.com>", "Hi", "the plaidness of it"), [{ id: "p", company: "Plaid", title: "PM" }])).toBeNull();
  });
});
