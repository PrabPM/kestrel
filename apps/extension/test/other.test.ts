import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { ProfileSchema } from "@kestrel/shared";
import { runAutofill } from "../src/engine";
import { answers, profile } from "./profile";

/** The candidate's school, degree or field is not on the employer's list: the list's own "Other" row is chosen. */
const abroad = ProfileSchema.parse({
  ...profile,
  education: [{ school: "Delhi Technological University", degree: "Bachelor of Technology", field: "Information Technology", startDate: "2015", endDate: "2019", gpa: "" }],
});
const page = (body: string) => new JSDOM(`<!doctype html><body><form>${body}</form></body>`, { url: "https://job-boards.greenhouse.io/acme/jobs/1", pretendToBeVisual: true }).window.document;
const sel = (name: string, label: string, opts: string[]) =>
  `<label for="${name}">${label}</label><select id="${name}" name="${name}"><option value="">Select…</option>${opts.map((o) => `<option value="${o}">${o}</option>`).join("")}</select>`;

describe("education lists without the candidate's answer", () => {
  it("chooses Other for a school that is not listed, and the school itself when it is", async () => {
    const doc = page(`<input name="first_name" aria-label="First name"><input name="email" aria-label="Email">
      ${sel("school", "School", ["Stanford University", "Massachusetts Institute of Technology", "Other"])}
      ${sel("discipline", "Discipline", ["Computer Science", "Economics", "Other - Not Listed"])}`);
    const r = await runAutofill({ doc, profile: abroad, answers, company: "Acme" });
    expect((doc.querySelector("[name=school]") as HTMLSelectElement).value).toBe("Other");
    expect((doc.querySelector("[name=discipline]") as HTMLSelectElement).value).toBe("Other - Not Listed");
    expect(r.items.find((i) => /school/i.test(i.label))).toMatchObject({ status: "filled", value: "Other" });

    const listed = page(`<input name="first_name" aria-label="First name">${sel("school", "School", ["Stanford University", "Other"])}`);
    await runAutofill({ doc: listed, profile, answers, company: "Acme" });
    expect((listed.querySelector("[name=school]") as HTMLSelectElement).value).toBe("Stanford University");
  });

  it("never falls back to Other outside education", async () => {
    const doc = page(`<input name="first_name" aria-label="First name">${sel("hear", "How did you hear about us?", ["LinkedIn", "Other"])}
      ${sel("country", "Country", ["Canada", "Other"])}`);
    const p = ProfileSchema.parse({ ...abroad, basics: { ...abroad.basics, country: "India" }, extras: { ...abroad.extras, howHeard: "A friend at a meetup" } });
    await runAutofill({ doc, profile: p, answers: [], company: "Acme" });
    expect((doc.querySelector("[name=country]") as HTMLSelectElement).value).toBe("");
  });
});
