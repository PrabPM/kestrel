import { describe, expect, it } from "vitest";
import { atsOf, outcomeOf, sanitizeCapture, summarize } from "@/lib/reliability";

const run = (o: Partial<Parameters<typeof summarize>[0][number]>) => ({ id: Math.random().toString(36), ats: "", stop: "", state: "submitted", title: "PM", company: "Acme", reason: "", url: "https://acme.wd5.myworkdayjobs.com/en-US/External/job/x", receipt: null, capture: null, updatedAt: new Date(), jobId: "workday:x", ...o });

describe("reliability", () => {
  it("puts each ending in the bucket that says who has to act", () => {
    expect(outcomeOf("submitted", "submitted")).toBe("success");
    expect(outcomeOf("ready", "review")).toBe("success");
    expect(outcomeOf("needs_you", "blockers")).toBe("question");
    expect(outcomeOf("needs_you", "captcha")).toBe("access");
    expect(outcomeOf("needs_you", "stuck")).toBe("failure");
    expect(outcomeOf("failed", "")).toBe("failure");
    expect(outcomeOf("skipped", "")).toBe("skipped");
    expect(outcomeOf("queued", "")).toBe("pending");
  });

  it("names the applicant system from the address", () => {
    expect(atsOf("https://acme.wd5.myworkdayjobs.com/en-US/External/job/x")).toBe("workday");
    expect(atsOf("https://boards.greenhouse.io/stripe/jobs/1")).toBe("greenhouse");
    expect(atsOf("https://careers.example.com/apply")).toBe("careers.example.com");
  });

  it("keeps the form's structure and nothing the candidate entered", () => {
    const c = sanitizeCapture({ ats: "icims", url: "https://x.icims.com/jobs/1/apply?email=maya@example.com&token=abc", title: "Apply", step: "Questions", errors: "Required", buttons: ["Next"],
      fields: [{ label: "Email", kind: "text", key: "email", required: true, status: "filled", value: "maya@example.com", options: undefined }], extension: "0.1.0", cookies: "secret" })!;
    expect(c.url).toBe("https://x.icims.com/jobs/1/apply");
    expect(JSON.stringify(c)).not.toMatch(/maya@example|token|secret/);
    expect((c.fields as Array<{ label: string }>)[0].label).toBe("Email");
    expect(sanitizeCapture("nope")).toBeNull();
  });

  it("sums runs by site, rates success, and lists the fields that stopped it", () => {
    const items = [{ label: "Years of SQL", status: "unanswered", required: true, kind: "text" }, { label: "Country", status: "failed", kind: "listbox_button", reason: "No option matched" }];
    const r = summarize([
      run({}), run({ state: "ready", stop: "review" }),
      run({ state: "needs_you", stop: "blockers", receipt: { items } }),
      run({ state: "needs_you", stop: "stuck", receipt: { items }, capture: { fields: [] } }),
      run({ state: "needs_you", stop: "gate" }),
      run({ state: "skipped" }),
      run({ url: "https://boards.greenhouse.io/x/jobs/1", jobId: "greenhouse:x:1" }),
      run({ jobId: "practice:acme:tpm", state: "failed" }),
    ]);
    const wd = r.sites.find((s) => s.ats === "workday")!;
    expect(wd).toMatchObject({ runs: 6, success: 2, question: 1, access: 1, failure: 1, skipped: 1 });
    expect(wd.rate).toBeCloseTo(2 / 5);
    expect(wd.automation).toBeCloseTo(2 / 3);
    expect(r.total.runs).toBe(7);
    expect(r.fields.map((f) => [f.label, f.status, f.count])).toEqual([["Country", "failed", 2], ["Years of SQL", "left open", 2]]); // on a tie, Kestrel's own failures first
    expect(r.recent.map((x) => x.stop).sort()).toEqual(["blockers", "gate", "stuck"]);
    expect(r.recent.find((x) => x.stop === "stuck")!.hasCapture).toBe(true);
  });
});
