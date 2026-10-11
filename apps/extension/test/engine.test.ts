import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { runAutofill, type FillReport, type ReportItem } from "../src/engine";
import { findAdvanceButton } from "../src/engine/advance";
import { findApplyControl } from "../src/engine/open";
import { answers, profile } from "./profile";

const fixture = (name: string, url: string) =>
  new JSDOM(readFileSync(fileURLToPath(new URL(`./fixtures/${name}.html`, import.meta.url)), "utf8"), { url, pretendToBeVisual: true }).window.document;

const find = (r: FillReport, label: RegExp): ReportItem => {
  const item = r.items.find((i) => label.test(i.label));
  if (!item) throw new Error(`no field matching ${label}; have: ${r.items.map((i) => i.label).join(" | ")}`);
  return item;
};
const value = (doc: Document, name: string) => (doc.querySelector(`[name="${name}"]`) as HTMLInputElement).value;

describe("Lever (real form markup)", () => {
  it("fills contact fields and answers eligibility from the profile only", async () => {
    const doc = fixture("lever", "https://jobs.lever.co/acme/123/apply");
    const r = await runAutofill({ doc, profile, answers, company: "Palantir" });

    expect(r.ats.id).toBe("lever");
    expect(value(doc, "name")).toBe("Maya Raman");
    expect(value(doc, "email")).toBe("maya.raman@example.com");
    expect(value(doc, "phone")).toBe("4155550134");
    expect(value(doc, "org")).toBe("Northwind Labs");
    expect(value(doc, "urls[LinkedIn]")).toBe(profile.basics.linkedin);
    expect(value(doc, "urls[GitHub]")).toBe(profile.basics.github);

    const auth = find(r, /legally authorized to work/i);
    expect(auth).toMatchObject({ status: "filled", value: "Yes", sensitive: true });
    const sponsor = find(r, /require sponsorship/i);
    expect(sponsor).toMatchObject({ status: "filled", value: "No", sensitive: true });
  });

  it("never answers citizenship or consent questions", async () => {
    const doc = fixture("lever", "https://jobs.lever.co/acme/123/apply");
    const r = await runAutofill({ doc, profile, answers, company: "Palantir" });
    expect(find(r, /Singapore citizen/i).status).toBe("needs_you");
    expect(find(r, /AI notetakers/i).status).toBe("needs_you");
    // …and the radios really are untouched.
    const consent = Array.from(doc.querySelectorAll<HTMLInputElement>("input[type=radio]")).filter((i) => /consent/i.test(i.value));
    expect(consent.some((i) => i.checked)).toBe(false);
  });

  it("offers a remembered essay as a suggestion instead of pasting it", async () => {
    const doc = fixture("lever", "https://jobs.lever.co/acme/123/apply");
    const r = await runAutofill({ doc, profile, answers, company: "Palantir" });
    const why = find(r, /Why do you want to work at Palantir/i);
    expect(why.status).toBe("suggested");
    expect(why.suggestion).toMatch(/billing and developer platforms/);
  });

  it("does not overwrite what the candidate already typed", async () => {
    const doc = fixture("lever", "https://jobs.lever.co/acme/123/apply");
    (doc.querySelector("[name=email]") as HTMLInputElement).value = "other@example.com";
    const r = await runAutofill({ doc, profile, answers });
    expect(find(r, /^Email/i)).toMatchObject({ status: "kept", value: "other@example.com" });
  });
});

describe("Workable (real form markup)", () => {
  it("fills native controls and leaves the declaration to the candidate", async () => {
    const doc = fixture("workable", "https://apply.workable.com/acme/j/ABC/apply/");
    const r = await runAutofill({ doc, profile, answers, company: "Hugging Face" });
    expect(r.ats.id).toBe("workable");
    expect(value(doc, "firstname")).toBe("Maya");
    expect(value(doc, "lastname")).toBe("Raman");
    expect(find(r, /eligible to work/i)).toMatchObject({ status: "filled", value: "YES" });
    expect(find(r, /everything in this application is true/i).status).toBe("needs_you");
    expect(find(r, /Privacy Notice/i).status).toBe("needs_you");
    expect(find(r, /Expected salary/i).status).toBe("filled");
  });
});

describe("Greenhouse and Ashby (real form markup, dry run)", () => {
  it("plans a Greenhouse form without touching it", async () => {
    const doc = fixture("greenhouse", "https://job-boards.greenhouse.io/acme/jobs/1");
    const before = doc.body.innerHTML.length;
    const r = await runAutofill({ doc, profile, answers, company: "Discord", write: false });
    expect(r.ats.id).toBe("greenhouse");
    expect(find(r, /^First Name/)).toMatchObject({ status: "suggested", suggestion: "Maya" });
    expect(find(r, /legally authorized/i)).toMatchObject({ status: "suggested", suggestion: "Yes" });
    expect(find(r, /^Disability Status/)).toMatchObject({ suggestion: "I prefer not to answer", sensitive: true });
    expect(find(r, /LGBTQ/i).status).toBe("needs_you");
    expect(find(r, /currently located in the US/i)).toMatchObject({ status: "suggested", source: "memory" });
    expect((doc.querySelector("#first_name") as HTMLInputElement).value).toBe("");
    expect(Math.abs(doc.body.innerHTML.length - before)).toBeLessThan(2000); // only our id attributes were added
  });

  it("reads Ashby's yes/no buttons as one question", async () => {
    const doc = fixture("ashby", "https://jobs.ashbyhq.com/acme/1/application");
    const r = await runAutofill({ doc, profile, answers, company: "Linear", write: false });
    expect(r.ats.id).toBe("ashby");
    const tz = r.items.filter((i) => /EU or equivalent timezone/i.test(i.label));
    expect(tz).toHaveLength(1);
    expect(tz[0].kind).toBe("button_group");
    expect(find(r, /^Name/)).toMatchObject({ suggestion: "Maya Raman" });
    expect(find(r, /^X$/)).toMatchObject({ key: "twitter" });
  });
});

describe("questions that hide", () => {
  const html = `<!doctype html><title>Product Manager @ Acme</title><form>
    <label for="n">Legal Name</label><input id="n" name="_systemfield_name" required>
    <label for="e">Email</label><input id="e" name="_systemfield_email" type="email" required>
    <label for="w">Where do you plan on working from?</label><input id="w" name="where">
    <div id="slot"></div>
  </form>`;
  const group = `<fieldset class="_fieldEntry ashby-application-form-input-checkbox-group">
      <label class="_heading _required ashby-application-form-question-title" for="q">Are you comfortable working in-person at the office (New York City) at least 3 days/week?</label>
      <div class="_option ashby-application-form-input-checkbox-group-option"><span class="ashby-application-form-input-checkbox-group-option-checkbox"><input type="checkbox" id="c0" name="No | Would prefer to work remotely"></span><label for="c0" class="ashby-application-form-input-checkbox-group-option-label">No | Would prefer to work remotely</label></div>
      <div class="_option ashby-application-form-input-checkbox-group-option"><span class="ashby-application-form-input-checkbox-group-option-checkbox"><input type="checkbox" id="c1" name="Yes | Able to relocate"></span><label for="c1" class="ashby-application-form-input-checkbox-group-option-label">Yes | Able to relocate to the NYC area upon offer acceptance and comfortable being in the office at least 3 days/week</label></div>
      <div><span><input type="checkbox" id="c2" name="Yes | Currently located"></span><label for="c2">Yes | Currently located in the broader NYC area and comfortable being in the office at least 3 days/week</label></div>
    </fieldset>`;
  const relocating = { ...profile, standing: { ...profile.standing, worksOnsite: "yes" as const } };

  it("treats differently-named checkboxes under one question as one required field", async () => {
    const doc = new JSDOM(html.replace('<div id="slot"></div>', group), { url: "https://jobs.ashbyhq.com/acme/1/application", pretendToBeVisual: true }).window.document;
    const r = await runAutofill({ doc, profile: relocating, answers: [], company: "Acme" });
    const q = find(r, /comfortable working in-person/);
    expect(q).toMatchObject({ kind: "checkbox_group", required: true, key: "onsite" });
    // Lives in San Francisco, willing to relocate: the "will relocate" yes is the true one.
    expect(q.status).toBe("filled");
    expect((doc.getElementById("c1") as HTMLInputElement).checked).toBe(true);
    expect((doc.getElementById("c0") as HTMLInputElement).checked || (doc.getElementById("c2") as HTMLInputElement).checked).toBe(false);
  });

  it("reports a question that only appears after an earlier answer", async () => {
    const dom = new JSDOM(html, { url: "https://jobs.ashbyhq.com/acme/1/application", pretendToBeVisual: true });
    const doc = dom.window.document;
    // The form reveals the office question once a location has been entered.
    doc.getElementById("w")!.addEventListener("change", () => { doc.getElementById("slot")!.innerHTML = group; });
    const noAnswer = { ...profile, standing: { ...profile.standing, worksOnsite: null } };
    const r = await runAutofill({ doc, profile: noAnswer, answers: [], company: "Acme" });
    expect(find(r, /comfortable working in-person/)).toMatchObject({ required: true });
    expect(find(r, /comfortable working in-person/).status).not.toBe("filled");
  });
});

describe("acknowledgements", () => {
  const html = `<!doctype html><title>Role @ Acme</title><form>
    <label for="n">Full name</label><input id="n" name="name" required>
    <label><input type="checkbox" id="ack" required> I understand that next steps will be sent via email and I have marked the sender address above as safe.</label>
    <fieldset><legend>We may use AI notetakers in interviews. Do you consent?</legend>
      <label><input type="radio" name="ai" value="y"> Yes, I consent</label><label><input type="radio" name="ai" value="n"> No, I do not consent</label></fieldset>
    <label for="sig">Electronic signature</label><input id="sig" name="sig">
  </form>`;
  const doc = () => new JSDOM(html, { url: "https://jobs.lever.co/acme/1/apply", pretendToBeVisual: true }).window.document;

  it("are left to the candidate by default", async () => {
    const d = doc();
    const r = await runAutofill({ doc: d, profile, answers: [] });
    expect(find(r, /next steps will be sent/).status).toBe("needs_you");
    expect((d.getElementById("ack") as HTMLInputElement).checked).toBe(false);
    expect((d.getElementById("sig") as HTMLInputElement).value).toBe("");
  });

  it("are completed when the profile says Kestrel may", async () => {
    const d = doc();
    const r = await runAutofill({ doc: d, profile: { ...profile, standing: { ...profile.standing, acknowledge: "yes" } }, answers: [] });
    expect(find(r, /next steps will be sent/).status).toBe("filled");
    expect((d.getElementById("ack") as HTMLInputElement).checked).toBe(true);
    expect(find(r, /AI notetakers/)).toMatchObject({ status: "filled", value: "Yes, I consent" });
    expect((d.getElementById("sig") as HTMLInputElement).value).toBe("Maya Raman");
  });
});

describe("finding the submit button", () => {
  const page = (body: string) => new JSDOM(`<!doctype html><body>${body}</body>`, { url: "https://job-boards.greenhouse.io/acme/jobs/1", pretendToBeVisual: true }).window.document;

  it("ignores a header 'Apply' that only scrolls to the form", () => {
    const doc = page(`<header><button type="button" id="jump">Apply</button></header>
      <form><input name="first_name"><button type="submit" id="real">Submit application</button></form>`);
    expect(findAdvanceButton(doc)).toMatchObject({ kind: "submit" });
    expect(findAdvanceButton(doc)!.el.id).toBe("real");
  });

  it("accepts 'Apply' when it is the form's own submit control", () => {
    const doc = page(`<form><input name="email"><button type="submit" id="go">Apply</button></form>`);
    expect(findAdvanceButton(doc)!.el.id).toBe("go");
  });

  it("returns nothing rather than guess", () => {
    expect(findAdvanceButton(page(`<button>Apply</button><button>Share</button>`))).toBeNull();
  });

  it("reads a wizard's Next and its final Submit", () => {
    const next = page(`<form><input name="a"><button type="button">Back</button><button type="button">Save and Continue</button></form>`);
    expect(findAdvanceButton(next)).toMatchObject({ kind: "next" });
    const wd = page(`<button data-automation-id="pageFooterNextButton">Submit</button>`);
    expect(findAdvanceButton(wd)).toMatchObject({ kind: "submit" });
  });
});

describe("opening the form from a posting", () => {
  const page = (body: string, url = "https://acme.example.com/jobs/1") => new JSDOM(`<!doctype html><body>${body}</body>`, { url, pretendToBeVisual: true }).window.document;
  // jsdom lays nothing out, so every element reports no box: give the ones under test a box.
  const boxed = (doc: Document) => { for (const el of Array.from(doc.querySelectorAll<HTMLElement>("a, button, input"))) el.getClientRects = () => [{}] as unknown as DOMRectList; return doc; };

  it("finds BambooHR's Apply button by its own hook", () => {
    const doc = boxed(page(`<button data-bi-id="careers-site-apply-button">Apply for This Job</button>`, "https://acme.bamboohr.com/careers/61"));
    expect(findApplyControl(doc, "bamboohr")?.textContent).toBe("Apply for This Job");
  });

  it("finds a plainly labelled Apply control on a site it does not know", () => {
    const doc = boxed(page(`<a href="/about">About</a><a href="/jobs/1/apply">Apply now →</a>`));
    expect(findApplyControl(doc, "generic")?.getAttribute("href")).toBe("/jobs/1/apply");
  });

  it("never takes a shortcut that hands the application to another service", () => {
    const doc = boxed(page(`<a href="https://www.linkedin.com/apply?x=1">Apply</a><button class="indeed-apply-button">Apply now</button><a href="mailto:jobs@acme.example.com">Apply</a>`));
    expect(findApplyControl(doc, "generic")).toBeNull();
  });

  it("never takes a form's own submit button", () => {
    const doc = boxed(page(`<form><input name="first_name"><input name="email" type="email"><textarea name="why"></textarea><button type="submit">Apply</button></form>`));
    expect(findApplyControl(doc, "generic")).toBeNull();
  });

  it("ignores controls that are hidden or switched off", () => {
    const doc = boxed(page(`<button disabled>Apply</button><div hidden><button>Apply now</button></div>`));
    expect(findApplyControl(doc, "generic")).toBeNull();
  });
});
