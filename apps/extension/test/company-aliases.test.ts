import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { normalizeQuestion, type SavedAnswer } from "@kestrel/shared";
import { detectAts, extractJobMeta, runAutofill } from "../src/engine";
import { profile } from "./profile";

/**
 * Evercommerce (Workday, 8 Nov 2026): the page names the employer "EverCommerce Solutions Inc." (its JSON-LD), the queue
 * and the Workday tenant "Evercommerce". The two essays saved for this very application were taken for another employer's,
 * left unused, and the run stopped on them.
 */
const VALUES = "List out at least two of our company values and describe how you would incorporate these into future positions.";
const SUCCESS = "What is your definition of success in this role?";
const saved = (id: string, question: string, company: string): SavedAnswer => ({
  id, question, normalized: normalizeQuestion(question, company), kind: "text", source: "ai_accepted", company,
  answer: `Two of ${company}'s values I would bring into this role are serving the needs of our customers and being a team of perpetual learners.`,
});

const page = (host: string, legal: string) => new JSDOM(`<!doctype html><head>
  <script type="application/ld+json">${JSON.stringify({ "@type": "JobPosting", title: "Product Manager: RCM", hiringOrganization: { "@type": "Organization", name: legal } })}</script>
</head><body><div data-automation-id="applyFlowPage"><form>
  <div><label for="q1">${VALUES}</label><textarea id="q1" required></textarea></div>
  <div><label for="q2">${SUCCESS}</label><textarea id="q2" required></textarea></div>
</form></div></body>`, { url: `https://${host}/en-US/careers/job/x/apply/applyManually`, pretendToBeVisual: true }).window.document;

const meta = (doc: Document) => extractJobMeta(doc, detectAts(doc.location, doc));

describe("answers saved for an employer under another of its names", () => {
  it("keeps every name the page gives the employer", () => {
    const m = meta(page("evercommerce.wd1.myworkdayjobs.com", "EverCommerce Solutions Inc."));
    expect(m.company).toBe("EverCommerce Solutions Inc.");
    expect(m.aliases).toContain("Evercommerce");
  });

  it("are entered when the names differ only by the words a legal name adds", async () => {
    const doc = page("evercommerce.wd1.myworkdayjobs.com", "EverCommerce Solutions Inc.");
    const m = meta(doc);
    const r = await runAutofill({ doc, profile, answers: [saved("v", VALUES, "Evercommerce"), saved("s", SUCCESS, "Evercommerce")], company: m.company, companyAliases: m.aliases });
    expect(r.items.filter((i) => i.status === "filled").map((i) => i.source)).toEqual(["memory", "memory"]);
    expect((doc.getElementById("q1") as HTMLTextAreaElement).value).toMatch(/^Two of Evercommerce's values/);
  });

  it("are entered under a name the page does not show, when the queue gives it", async () => {
    const answers = [saved("v", VALUES, "NCR"), saved("s", SUCCESS, "NCR")];
    let doc = page("ncr.wd1.myworkdayjobs.com", "NCR Voyix Corporation");
    // Without the tenant (or the queue's name) these are another employer's: never entered, never offered.
    const bare = await runAutofill({ doc, profile, answers, company: "NCR Voyix Corporation" });
    expect(bare.items.every((i) => i.status === "unanswered")).toBe(true);
    doc = page("ncr.wd1.myworkdayjobs.com", "NCR Voyix Corporation");
    const m = meta(doc);
    const r = await runAutofill({ doc, profile, answers, company: m.company, companyAliases: m.aliases });
    expect(r.items.map((i) => i.status)).toEqual(["filled", "filled"]);
  });

  it("are still never given to a different employer", async () => {
    const doc = page("acme.wd1.myworkdayjobs.com", "Acme Health Inc.");
    const m = meta(doc);
    const r = await runAutofill({ doc, profile, answers: [saved("v", VALUES, "Evercommerce")], company: m.company, companyAliases: [...(m.aliases ?? []), "Acme"] });
    expect(r.items.find((i) => i.label.startsWith("List out"))?.status).toBe("unanswered");
    expect((doc.getElementById("q1") as HTMLTextAreaElement).value).toBe("");
  });
});
