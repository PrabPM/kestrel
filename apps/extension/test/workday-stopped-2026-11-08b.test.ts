import { JSDOM } from "jsdom";
import { describe, expect, it } from "vitest";
import { detectAts, extractJobMeta, runAutofill, type FillReport, type ReportItem } from "../src/engine";
import { answers, profile } from "./profile";

/**
 * Workday runs that stopped on 8 Nov 2026 on fields the record or the candidate's standing consent settles, for want of a
 * mechanic. Modeled pages, not captures: the labels and rows are those the runs reported.
 */
const page = (body: string, url = "https://acme.wd5.myworkdayjobs.com/en-US/External/job/Atlanta-GA/Product-Manager_R1/apply/applyManually") =>
  new JSDOM(`<!doctype html><title>Apply</title><body><form>${body}</form></body>`, { url, pretendToBeVisual: true }).window.document;
const item = (r: FillReport, label: RegExp): ReportItem => {
  const it = r.items.find((i) => label.test(i.label));
  if (!it) throw new Error(`no field matching ${label}; have: ${r.items.map((i) => i.label).join(" | ")}`);
  return it;
};
/** The owner's record, as far as these questions go. */
const owner = {
  ...profile,
  eligibility: { ...profile.eligibility, usCitizen: "yes" as const, holdsClearance: "no" as const },
  standing: { ...profile.standing, acknowledge: "yes" as const, relatedToEmployee: "no" as const, governmentEmployee: "no" as const },
  demographics: { ...profile.demographics, race: "decline" as const, hispanic: "decline" as const },
  extras: { ...profile.extras, earliestStart: "2026-12-01", noticePeriod: "2 weeks" },
};

/** Workday's list button: its rows are mounted when it is opened and removed on a pick. */
function listbox(doc: Document, id: string, rows: string[]): void {
  const btn = doc.getElementById(id)!;
  btn.addEventListener("keydown", (e) => { if ((e as KeyboardEvent).key === "Escape") doc.querySelector("[role='listbox']")?.remove(); });
  btn.addEventListener("click", () => {
    if (doc.querySelector("[role='listbox']")) return;
    const ul = doc.createElement("ul");
    ul.setAttribute("role", "listbox");
    for (const t of rows) {
      const li = doc.createElement("li");
      li.setAttribute("role", "option");
      li.textContent = t;
      li.addEventListener("click", () => { btn.textContent = t; ul.remove(); });
      ul.append(li);
    }
    doc.body.append(ul);
  });
}

/**
 * Workday's date input, as its script behaves (apply.min.js, read 8 Nov 2026): the date is taken when focus leaves the
 * group. A date missing a part is refused (the field is emptied) and the parts are redrawn from what was taken, the
 * first piece as the year: "12" from the month alone put 12 in the year box.
 */
function workdayDate(doc: Document, wrapId: string): { committed: () => string | undefined } {
  const wrap = doc.getElementById(wrapId)!;
  const [mm, dd, yyyy] = ["Month", "Day", "Year"].map((n) => wrap.querySelector<HTMLInputElement>(`input[aria-label='${n}']`)!);
  let committed: string | undefined;
  let last = "";
  wrap.addEventListener("focusout", (e) => {
    const to = ((e as FocusEvent).relatedTarget as Node | null) ?? doc.activeElement;
    if (to && wrap.contains(to)) return;
    const o = [yyyy.value, mm.value && mm.value.padStart(2, "0"), dd.value && dd.value.padStart(2, "0")].filter(Boolean).join("-");
    if (o === last) return;
    last = o;
    committed = yyyy.value && mm.value && dd.value ? o : undefined;
    const [y = "", m = "", d = ""] = o.split("-");
    yyyy.value = y; mm.value = m; dd.value = d;
  });
  return { committed: () => committed };
}

describe("Workday's desired start date (Thyssenkrupp, Cambium Learning)", () => {
  const body = `<div data-automation-id="formField-desiredStartDate"><fieldset><legend><label>What is your desired start date?<abbr>*</abbr></label></legend>
    <div id="sd" role="group" data-automation-id="dateInputWrapper">
      <input role="spinbutton" aria-required="true" aria-label="Month" aria-valuetext="MM" data-automation-id="dateSectionMonth-input">
      <input role="spinbutton" aria-required="true" aria-label="Day" aria-valuetext="DD" data-automation-id="dateSectionDay-input">
      <input role="spinbutton" aria-required="true" aria-label="Year" aria-valuetext="YYYY" data-automation-id="dateSectionYear-input">
    </div></fieldset></div>`;

  it("is entered whole and taken whole, where focus never lands in the group", async () => {
    const doc = page(body);
    // A run in a frame on Kestrel's Autopilot page: the page's focus() calls do not move focus.
    (doc.defaultView as unknown as { HTMLElement: typeof HTMLElement }).HTMLElement.prototype.focus = function () {};
    const date = workdayDate(doc, "sd");
    const r = await runAutofill({ doc, profile: owner, answers, company: "Thyssenkruppmaterialsna" });
    expect(item(r, /desired start date/)).toMatchObject({ kind: "date_parts", key: "start_date", status: "filled" });
    expect(date.committed()).toBe("2026-12-01");
  });

  it("is taken whole where focus does land", async () => {
    const doc = page(body);
    const date = workdayDate(doc, "sd");
    const r = await runAutofill({ doc, profile: owner, answers, company: "Cambiumlearning" });
    expect(item(r, /desired start date/).status).toBe("filled");
    expect(date.committed()).toBe("2026-12-01");
  });
});

describe("Workday's Terms and Conditions tick box, however the tenant words it (GSK, Travelers)", () => {
  const box = (label: string) => `<div data-automation-id="formField-acceptTermsAndAgreements"><label for="termsAndConditions--acceptTermsAndAgreements">${label}</label>
    <input type="checkbox" id="termsAndConditions--acceptTermsAndAgreements" aria-required="true" required></div>`;

  it("is ticked under the candidate's standing consent", async () => {
    for (const label of ["Please select the tick box to continue.", "You must AGREE to proceed.", "Terms"]) {
      const doc = page(box(label));
      const r = await runAutofill({ doc, profile: owner, answers, company: "GSK" });
      expect(item(r, /./)).toMatchObject({ key: "acknowledgement", status: "filled" });
      expect((doc.getElementById("termsAndConditions--acceptTermsAndAgreements") as HTMLInputElement).checked).toBe(true);
    }
  });

  it("is left for a candidate who has not given that consent", async () => {
    const doc = page(box("Please select the tick box to continue."));
    const r = await runAutofill({ doc, profile: { ...owner, standing: { ...owner.standing, acknowledge: null } }, answers, company: "GSK" });
    expect(item(r, /tick box/).status).toBe("needs_you");
    expect((doc.getElementById("termsAndConditions--acceptTermsAndAgreements") as HTMLInputElement).checked).toBe(false);
  });
});

describe("race / ethnicity lists whose decline row Kestrel did not know (Travelers, Guidewire)", () => {
  it("chooses Travelers' “Not Declaring” for a candidate who declines", async () => {
    const doc = page(`<label for="r">Please select the race/ethnicity that best applies to you:</label><select id="r" required><option value="">Select One</option>
      <option>Asian (United States of America)</option><option>Not Declaring (United States of America)</option><option>White (United States of America)</option></select>`);
    const r = await runAutofill({ doc, profile: owner, answers, company: "Travelers" });
    expect(item(r, /race\/ethnicity/)).toMatchObject({ key: "race", status: "filled", value: "Not Declaring (United States of America)" });
  });

  it("reads Guidewire's “Ethnicity” under an equal-opportunity heading as the ethnicity question, not a job's city", async () => {
    const doc = page(`<section><h3>Equal Employment Opportunity</h3><label for="e">Ethnicity</label><select id="e" required><option value="">Select One</option>
      <option>Asian (Not Hispanic or Latino) (United States of America)</option><option>Decline to State (United States of America)</option><option>Hispanic or Latino (United States of America)</option></select></section>`);
    const r = await runAutofill({ doc, profile: owner, answers, company: "Guidewire" });
    expect(item(r, /^Ethnicity$/)).toMatchObject({ key: "race", status: "filled", value: "Decline to State (United States of America)" });
  });
});

describe("questions the record answers once they are read right", () => {
  it("answers Q2's time from an offer to a start with the notice period", async () => {
    const doc = page(`<label for="n">From the point of an offer, how much time would you need before you’re able to start?</label><textarea id="n" required></textarea>`);
    const r = await runAutofill({ doc, profile: owner, answers, company: "Q2ebanking" });
    expect(item(r, /point of an offer/)).toMatchObject({ key: "notice_period", status: "filled", value: "2 weeks" });
  });

  it("answers Q2's anti-nepotism question from the standing answer on relatives", async () => {
    const doc = page(`<label for="q">As part of Q2’s employee handbook, all Q2 employees must comply with Anti-Nepotism Policy (shared below). Do you have a family or close personal relationship with any current Q2 employee?</label>
      <select id="q" required><option value="">Select One</option><option>Yes</option><option>No</option></select>`);
    const r = await runAutofill({ doc, profile: owner, answers, company: "Q2ebanking" });
    expect(item(r, /Anti-Nepotism/)).toMatchObject({ key: "employee_relations", status: "filled", value: "No" });
  });

  it("answers Pennant's I-9 agreement as an acknowledgement, not a request for a Social Security number", async () => {
    const doc = page(`<label for="i9">I agree to submit the Employment Verification Form (I-9) within three business days of employment, providing documentation for identity and eligibility. A valid social security number is required for employment.</label>
      <select id="i9" required><option value="">Select One</option><option>Yes</option><option>No</option></select>`);
    const r = await runAutofill({ doc, profile: owner, answers, company: "Pennant" });
    expect(item(r, /I-9/)).toMatchObject({ key: "acknowledgement", status: "filled", value: "Yes" });
  });

  it("answers NGC's “Have you ever held a security clearance?” No from the record", async () => {
    const doc = page(`<div data-automation-id="formField-c"><label id="cl">Have you ever held a security clearance?</label><button type="button" aria-haspopup="listbox" aria-labelledby="cl" id="c">Select One</button></div>`);
    listbox(doc, "c", ["Select One", "Yes", "No"]);
    const r = await runAutofill({ doc, profile: owner, answers, company: "NGC" });
    expect(item(r, /security clearance/)).toMatchObject({ key: "clearance", status: "filled", value: "No" });
  });

  it("chooses Recar's permanent-authorization row, which shows only once the list is opened", async () => {
    const doc = page(`<div data-automation-id="formField-w"><label id="wl">You answered 'Yes' to the previous question. Please choose the answer below which most accurately fits your situation.</label>
      <button type="button" aria-haspopup="listbox" aria-labelledby="wl" id="w">Select One</button></div>`);
    listbox(doc, "w", ["Select One", "I have an active temporary work permit", "I am authorized to work permanently in the country"]);
    const r = await runAutofill({ doc, profile: owner, answers, company: "Recar" });
    expect(item(r, /previous question/)).toMatchObject({ key: "work_permit_kind", status: "filled", value: "I am authorized to work permanently in the country" });
  });
});

describe("NGC's export-control status list", () => {
  const LABEL = "For purposes of complying with Federal Export Control laws, please select one of the following:";
  const ROWS = ["Select One", "U.S. Citizen or U.S. National", "U.S. Lawful Permanent Resident", "Protected Individual (Asylee or Refugee)", "None of the above"];
  const body = `<div data-automation-id="formField-x"><label id="xl">${LABEL}</label><button type="button" aria-haspopup="listbox" aria-labelledby="xl" id="x">Select One</button></div>
    <div data-automation-id="formField-o"><label id="ol">Are you also a citizen of another country?</label><button type="button" aria-haspopup="listbox" aria-labelledby="ol" id="o">Select One</button></div>`;

  it("takes the row that states U.S. citizenship, for a citizen, and leaves the other citizenship question when the record says nothing of it", async () => {
    const doc = page(body);
    listbox(doc, "x", ROWS);
    listbox(doc, "o", ["Select One", "Yes", "No"]);
    const r = await runAutofill({ doc, profile: owner, answers, company: "NGC" });
    expect(item(r, /Export Control/)).toMatchObject({ status: "filled", value: "U.S. Citizen or U.S. National" });
    expect(item(r, /another country/)).toMatchObject({ key: "other_citizenship", status: "needs_you" });
    expect(doc.getElementById("o")!.textContent).toBe("Select One");
  });

  it("answers the other citizenship question No once the record says U.S. only (8 Nov 2026)", async () => {
    const doc = page(body);
    listbox(doc, "x", ROWS);
    listbox(doc, "o", ["Select One", "Yes", "No"]);
    const r = await runAutofill({ doc, profile: { ...owner, eligibility: { ...owner.eligibility, otherCitizenship: "no" as const } }, answers, company: "NGC" });
    expect(item(r, /another country/)).toMatchObject({ key: "other_citizenship", status: "filled", value: "No" });
  });

  it("chooses nothing for a candidate whose record does not say they are a citizen", async () => {
    const doc = page(body);
    listbox(doc, "x", ROWS);
    listbox(doc, "o", ["Select One", "Yes", "No"]);
    const r = await runAutofill({ doc, profile: { ...owner, eligibility: { ...owner.eligibility, usCitizen: null } }, answers, company: "NGC" });
    expect(item(r, /Export Control/).status).toBe("needs_you");
    expect(doc.getElementById("x")!.textContent).toBe("Select One");
  });
});

describe("where a Workday posting is, on its apply pages (F.N.B.)", () => {
  const url = "https://fnbcorp.wd501.myworkdayjobs.com/en-US/FNBCORP/job/Pittsburgh-PA/Senior-Product-Manager---Merchant-Services_2026-01932/apply/applyManually";

  it("is read from the posting's address", () => {
    const doc = page("", url);
    expect(extractJobMeta(doc, detectAts(doc.location, doc)).location).toBe("Pittsburgh, PA");
  });

  it("answers “Is the position you are applying to within the state of Maryland?”", async () => {
    const doc = page(`<label for="md">Is the position you are applying to within the state of Maryland?</label><select id="md" required><option value="">Select One</option><option>Yes</option><option>No</option></select>`, url);
    const meta = extractJobMeta(doc, detectAts(doc.location, doc));
    const r = await runAutofill({ doc, profile: owner, answers, company: meta.company, jobLocation: meta.location });
    expect(item(r, /state of Maryland/)).toMatchObject({ status: "filled", value: "No" });
  });
});
