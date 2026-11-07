import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { JSDOM } from "jsdom";
import { beforeAll, describe, expect, it } from "vitest";
import { currentStep, detectAts, detectGate, runAutofill, type FillReport, type ReportItem } from "../src/engine";
import { findAdvanceButton } from "../src/engine/advance";
import { ProfileSchema } from "@kestrel/shared";
import { answers, profile } from "./profile";

/**
 * Fixtures here were cut from live pages reached without signing in (see docs/ATS-SUPPORT.md).
 * jsdom has no layout and no framework behind the markup, so these tests cover what is decided
 * from the DOM alone — which control is which question, what is required, what is never touched —
 * and the native controls that can be written and read back. Custom dropdowns are exercised by the
 * live smoke test (e2e/live.e2e.ts).
 */
const load = (path: string, url: string) =>
  new JSDOM(readFileSync(fileURLToPath(new URL(`./fixtures/${path}.html`, import.meta.url)), "utf8"), { url, pretendToBeVisual: true }).window.document;
const inline = (body: string, url = "https://careers.example.com/apply") => new JSDOM(`<!doctype html><title>Role @ Acme</title><body>${body}</body>`, { url, pretendToBeVisual: true }).window.document;

const find = (r: FillReport, label: RegExp): ReportItem => {
  const item = r.items.find((i) => label.test(i.label));
  if (!item) throw new Error(`no field matching ${label}; have: ${r.items.map((i) => i.label).join(" | ")}`);
  return item;
};
const input = (doc: Document, sel: string) => doc.querySelector(sel) as HTMLInputElement;
const plan = (doc: Document) => runAutofill({ doc, profile, answers, write: false });

describe("which system is this?", () => {
  const at = (url: string) => { const u = new URL(url); return detectAts({ hostname: u.hostname, pathname: u.pathname }).id; };

  it("recognises every supported host", () => {
    const cases: Array<[string, string]> = [
      ["https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/job/x/apply/applyManually", "workday"],
      ["https://careers-peraton.icims.com/jobs/171974/j2ee-software-engineer/job", "icims"],
      ["https://jobs.smartrecruiters.com/oneclick-ui/company/ServiceNow/publication/d7f94241", "smartrecruiters"],
      ["https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/210594721/apply/email", "oracle"],
      ["https://textron.taleo.net/careersection/textron/jobdetail.ftl?job=342992", "taleo"],
      ["https://phg.tbe.taleo.net/phg02/ats/careers/v2/applyRequisition?org=CAREUSA", "taleo"],
      ["https://career5.successfactors.eu/careers?company=schaeffler", "successfactors"],
      ["https://career55.sapsf.eu/careers?company=volvoinfor", "successfactors"],
      ["https://jobs.jobvite.com/planetfitness/job/o1geffwu/apply", "jobvite"],
      ["https://neighbor.bamboohr.com/careers/61", "bamboohr"],
      ["https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?cid=x", "adp"],
      ["https://myjobs.adp.com/centralbancompany/cx/job-details?reqId=1", "adp"],
      ["https://recruiting.ultipro.com/HOL1002HPHM/JobBoard/be27b89b/OpportunityDetail?opportunityId=c4b1", "ukg"],
      ["https://recruiting2.ultipro.com/HEL1006HELI/JobBoard/73d20f56/OpportunityDetail", "ukg"],
      ["https://signin-us.ultipro.com/u/login", "ukg"],
      ["https://secure5.saashr.com/ta/OESG20.careers?CareersSearch", "ukg"],
      ["https://ats.rippling.com/theguarantors-open-positions/jobs/40594c89/apply", "rippling"],
      ["https://jobs.dayforcehcm.com/en-US/herffjones/HERFFJONESCANDIDATEPORTAL/jobs/6286", "dayforce"],
      ["https://recruiting.paylocity.com/Recruiting/Jobs/Apply/4287414", "paylocity"],
      ["https://2000recruiting.paylocity.com/Recruiting/Jobs/Details/39873", "paylocity"],
      ["https://activeminds.applytojob.com/apply/7Nxo8aMBNW/Marketing-Manager", "jazzhr"],
      ["https://career.teamtailor.com/jobs/7538468-mid-market-account-executive-chicago", "teamtailor"],
      ["https://timedoctor.recruitee.com/o/lifecycle-marketing-manager/c/new", "recruitee"],
      ["https://sourcefit.breezy.hr/p/f657a2173710-aba-authorization-specialist/apply", "breezy"],
      ["https://clark.jobs.personio.de/job/2415353/apply", "personio"],
    ];
    for (const [url, id] of cases) expect([url, at(url)]).toEqual([url, id]);
  });

  it("does not claim an Oracle Cloud page that is not the careers site", () => {
    expect(at("https://cloud.oraclecloud.com/console/home")).toBe("generic");
  });

  it("recognises a system served from the employer's own domain by its markup", () => {
    const oracle = load("gates/oracle-email", "https://careers.oracle.com/en/sites/jobsearch/job/345235/apply/email");
    expect(detectAts(oracle.defaultView!.location, oracle).id).toBe("oracle");
    const sf = load("successfactors", "https://careers.example.com/careers?company=acme");
    expect(detectAts(sf.defaultView!.location, sf).id).toBe("successfactors");
    const df = load("dayforce", "https://careers.example.com/jobs/6286/apply");
    expect(detectAts(df.defaultView!.location, df).id).toBe("dayforce");
    // The smaller systems are mostly served from the employer's careers domain.
    for (const id of ["paylocity", "jazzhr", "teamtailor", "recruitee", "breezy", "personio"]) {
      const doc = load(id, "https://careers.example.com/jobs/1/apply");
      expect([id, detectAts(doc.defaultView!.location, doc).id]).toEqual([id, id]);
    }
  });
});

describe("what stands in front of the form", () => {
  const cases: Array<[string, string, string]> = [
    ["workday-chooser", "https://nvidia.wd5.myworkdayjobs.com/en-US/X/job/y/apply/applyManually", "sign_in"],
    ["workday-create-account", "https://salesforce.wd12.myworkdayjobs.com/en-US/X/job/y/apply/applyManually", "sign_in"],
    ["workday-sign-in", "https://nvidia.wd5.myworkdayjobs.com/en-US/X/job/y/apply/applyManually", "sign_in"],
    ["icims-email", "https://careers-peraton.icims.com/jobs/171974/x/login?in_iframe=1", "email"],
    ["oracle-email", "https://jpmc.fa.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1001/job/210594721/apply/email", "email"],
    ["taleo-login", "https://textron.taleo.net/careersection/iam/accessmanagement/login.jsf", "sign_in"],
    ["taleo-guest-email", "https://textron.taleo.net/careersection/x/applyasguest/applyAsGuestEmailPage.jsf", "email"],
    ["successfactors-login", "https://career5.successfactors.eu/careers?company=Atos", "sign_in"],
    ["adp-wfn-identity", "https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?cid=x", "email"],
    ["adp-myjobs-identity", "https://myjobs.adp.com/centralbancompany/auth", "email"],
    ["ukg-login", "https://signin-us.ultipro.com/u/login", "sign_in"],
    ["jobvite-consent", "https://jobs.jobvite.com/egnyte/job/o0LMAfwR/apply", "consent"],
    ["dayforce-privacy", "https://jobs.dayforcehcm.com/en-US/hhglobal/candidateportal/jobs/26499/apply/manualApplication", "consent"],
    ["smartrecruiters-botwall", "https://jobs.smartrecruiters.com/oneclick-ui/company/ServiceNow/publication/x", "bot_check"],
  ];
  for (const [name, url, kind] of cases) {
    it(`${name}: ${kind}`, () => {
      const doc = load(`gates/${name}`, url);
      expect(detectGate(doc, detectAts(doc.defaultView!.location, doc).id)?.kind).toBe(kind);
    });
  }

  it("is silent on an ordinary application form", () => {
    const doc = load("rippling", "https://ats.rippling.com/acme/jobs/1/apply");
    expect(detectGate(doc, "rippling")).toBeNull();
  });

  it("types nothing on a gate: a sign-in page gets no email and no password", async () => {
    const doc = load("gates/workday-create-account", "https://salesforce.wd12.myworkdayjobs.com/en-US/X/job/y/apply/applyManually");
    await runAutofill({ doc, profile, answers });
    for (const p of Array.from(doc.querySelectorAll<HTMLInputElement>("input[type='password']"))) expect(p.value).toBe("");
    // Workday's bot trap must stay empty too.
    expect(input(doc, "[data-automation-id='beecatcher']")?.value ?? "").toBe("");
  });

  it("does not put the candidate's email into a sign-in box, or tick the account's terms, whatever the profile allows", async () => {
    // On a live tenant the first supervised run typed the email into Sign In: a gate is not a form.
    const willing = { ...profile, standing: { ...profile.standing, acknowledge: "yes" as const } };
    for (const [name, url] of [["workday-sign-in", "https://nvidia.wd5.myworkdayjobs.com/en-US/X/job/y/apply/applyManually"], ["workday-create-account", "https://salesforce.wd12.myworkdayjobs.com/en-US/X/job/y/apply/applyManually"]]) {
      const doc = load(`gates/${name}`, url);
      const r = await runAutofill({ doc, profile: willing, answers });
      expect([name, r.items.length]).toEqual([name, 0]);
      expect(input(doc, "[data-automation-id='email']").value).toBe("");
      for (const box of Array.from(doc.querySelectorAll<HTMLInputElement>("input[type='checkbox']"))) expect(box.checked).toBe(false);
    }
  });
});

describe("Rippling (real form markup)", () => {
  const url = "https://ats.rippling.com/theguarantors-open-positions/jobs/40594c89/apply";
  // Filling walks every custom dropdown, which jsdom cannot open; do it once and share the result.
  let doc: Document;
  let r: FillReport;
  beforeAll(async () => { doc = load("rippling", url); r = await runAutofill({ doc, profile, answers }); }, 120_000);

  it("fills the contact fields and answers eligibility from the profile only", () => {
    expect(r.ats.id).toBe("rippling");
    expect(input(doc, "[data-testid='input-first_name']").value).toBe("Maya");
    expect(input(doc, "[data-testid='input-last_name']").value).toBe("Raman");
    expect(input(doc, "[data-testid='input-email']").value).toBe("maya.raman@example.com");
    expect(input(doc, "[data-testid='input-phone_number']").value).toBe("4155550134");
    expect(input(doc, "[data-testid='input-current_company']").value).toBe("Northwind Labs");
    expect(find(r, /legally authorized to work/i)).toMatchObject({ status: "filled", value: "Yes", sensitive: true });
    expect(find(r, /require visa sponsorship/i)).toMatchObject({ status: "filled", value: "No" });
    expect(find(r, /requested base salary/i)).toMatchObject({ status: "filled", value: "190000", required: true });
  });

  it("reads the question from the paragraph above a control, not from the upload next door", async () => {
    const r = await plan(load("rippling", url));
    expect(r.items.some((i) => /drop or select/i.test(i.label))).toBe(false);
    expect(find(r, /3\+ years of experience in product management/)).toMatchObject({ kind: "listbox_button", required: true });
    expect(find(r, /commute into our NYC office/)).toMatchObject({ key: "onsite", kind: "radio" });
  });

  it("keeps the dialling code already chosen and never guesses citizenship", () => {
    expect(r.items.find((i) => i.key === "phone_country")).toMatchObject({ status: "kept", value: "+1 US" });
    const status = find(r, /confirm your work authorization status/);
    expect(status).toMatchObject({ key: "us_citizen", status: "needs_you" });
    expect(Array.from(doc.querySelectorAll<HTMLInputElement>("[data-testid^='radio-customQuestions'][value='US Citizen']")).some((x) => x.checked)).toBe(false);
  });

  it("declines text messages when the profile says so, reading each option's own label", () => {
    const sms = find(r, /agreement to receive text message updates/);
    expect(sms).toMatchObject({ key: "marketing_consent", status: "filled" });
    expect(sms.value).toMatch(/^No - I do not consent/);
    expect(input(doc, "input[name='sms_opt_in'][value='false']").checked).toBe(true);
  });

  it("tells the two uploads apart and sees that Submit is still switched off", async () => {
    const r = await plan(load("rippling", url));
    expect(r.items.filter((i) => i.key === "resume")).toHaveLength(1);
    expect(r.items.some((i) => i.key === "cover_letter")).toBe(false); // optional: not surfaced
    expect(findAdvanceButton(load("rippling", url))).toMatchObject({ kind: "submit", disabled: true });
  });
});

describe("Dayforce (real form markup)", () => {
  const url = "https://jobs.dayforcehcm.com/en-US/herffjones/HERFFJONESCANDIDATEPORTAL/jobs/6286/apply/manualApplication";
  const id = (doc: Document, field: string) => input(doc, `#jobPostingApplication_${field}`);
  let doc: Document;
  let r: FillReport;
  beforeAll(async () => { doc = load("dayforce", url); r = await runAutofill({ doc, profile, answers }); }, 180_000);

  it("knows the step and which button moves on", () => {
    const doc = load("dayforce", url);
    expect(currentStep(doc, "dayforce")).toBe("Candidate Info");
    const next = findAdvanceButton(doc);
    expect(next).toMatchObject({ kind: "next" });
    expect(next!.el.getAttribute("test-id")).toBe("application-next-step");
  });

  it("fills personal details, including the email typed twice", () => {
    expect(r.ats.id).toBe("dayforce");
    expect(id(doc, "personalInfo_email").value).toBe("maya.raman@example.com");
    expect(id(doc, "personalInfo_confirmEmail").value).toBe("maya.raman@example.com");
    expect(id(doc, "personalInfo_firstName").value).toBe("Maya");
    expect(id(doc, "personalInfo_lastName").value).toBe("Raman");
    expect(id(doc, "personalInfo_mobilePhone").value).toBe("4155550134");
    expect(id(doc, "personalInfo_address1").value).toBe("500 Example Street");
    expect(id(doc, "personalInfo_city").value).toBe("San Francisco");
    expect(id(doc, "personalInfo_postalCode").value).toBe("94107");
    expect(id(doc, "personalInfo_linkedInURL").value).toBe(profile.basics.linkedin);
    expect(r.items.filter((i) => i.key === "phone_country")).toHaveLength(2);
    expect(r.items.some((i) => /recaptcha/i.test(i.label) || i.status === "failed" && i.kind === "textarea")).toBe(false);
  });

  it("fills the education and work blocks from the matching profile entries", () => {
    expect(id(doc, "educationHistory_0_schoolName").value).toBe("Stanford University");
    expect(id(doc, "educationHistory_0_degreeName").value).toBe("Master of Business Administration");
    expect(id(doc, "educationHistory_0_majorName").value).toBe("Business Administration");
    expect(id(doc, "educationHistory_0_gpa").value).toBe("3.8");
    expect(id(doc, "workHistory_0_title").value).toBe("Senior Product Manager");
    expect(id(doc, "workHistory_0_companyName").value).toBe("Northwind Labs");
    expect(id(doc, "workHistory_0_effectiveStart").value).toBe("2022-03-01");
    expect(id(doc, "workHistory_0_isCurrent").checked).toBe(true);
    expect(id(doc, "workHistory_0_city").value).toBe("San Francisco");
    expect((doc.querySelector("#jobPostingApplication_workHistory_0_description") as HTMLTextAreaElement).value).toMatch(/LLM evaluation product/);
    expect(find(r, /^Position Title/).section).toBe("Work experience 1");
  });

  it("does not invent what the profile does not hold", () => {
    // The profile has only the years of the degree; a date box needs a day.
    const start = r.items.find((i) => i.key === "edu_start")!;
    expect(start).toMatchObject({ status: "unanswered", required: true });
    expect(id(doc, "educationHistory_0_effectiveStart").value).toBe("");
    // The school's city is not the candidate's city.
    expect(id(doc, "educationHistory_0_city").value).toBe("");
    // A current job has no end date.
    expect(id(doc, "workHistory_0_effectiveEnd").value).toBe("");
  });
});

describe("BambooHR (real form markup)", () => {
  const url = "https://neighbor.bamboohr.com/careers/61";

  it("fills native fields, marks what is required and leaves the bot trap empty", async () => {
    const doc = load("bamboohr", url);
    const r = await runAutofill({ doc, profile, answers });
    expect(r.ats.id).toBe("bamboohr");
    expect(input(doc, "[name='firstName']").value).toBe("Maya");
    expect(input(doc, "[name='lastName']").value).toBe("Raman");
    expect(input(doc, "[name='email']").value).toBe("maya.raman@example.com");
    expect(input(doc, "[name='phone']").value).toBe("4155550134");
    expect(input(doc, "[name='streetAddress.value']").value).toBe("500 Example Street");
    expect(input(doc, "[name='city.value']").value).toBe("San Francisco");
    expect(input(doc, "[name='zip.value']").value).toBe("94107");
    expect(input(doc, "[name='desiredPay']").value).toBe("190000");
    expect(input(doc, "[name='linkedinUrl']").value).toBe(profile.basics.linkedin);
    expect(find(r, /^First Name/).required).toBe(true);
    expect(find(r, /^Desired Pay/).required).toBe(false);
    expect(input(doc, "#nickname_hpcsaf").value).toBe("");
    expect(r.items.some((i) => /leave this field blank/i.test(i.label))).toBe(false);
  });

  it("sees its custom dropdowns as one question each, with the label of the hidden select", async () => {
    const r = await plan(load("bamboohr", url));
    expect(find(r, /^State$/)).toMatchObject({ key: "state", kind: "listbox_button", required: true, status: "suggested", suggestion: "California" });
    expect(find(r, /^Country$/)).toMatchObject({ key: "country", status: "kept", value: "United States" });
    expect(r.items.filter((i) => /^(State|Country)$/.test(i.label))).toHaveLength(2);
  });

  it("does not type words into a date picker", async () => {
    const r = await plan(load("bamboohr", url));
    expect(find(r, /^Date Available/)).toMatchObject({ key: "start_date", status: "unanswered" });
    expect(r.items.find((i) => i.key === "resume")).toMatchObject({ required: true });
  });
});

describe("Jobvite (real form markup)", () => {
  const url = "https://jobs.jobvite.com/planetfitness/job/o1geffwu/apply";

  it("fills the first step and knows the hidden upload is the resume", async () => {
    const doc = load("jobvite", url);
    const r = await runAutofill({ doc, profile, answers });
    expect(r.ats.id).toBe("jobvite");
    expect(input(doc, "[autocomplete='given-name']").value).toBe("Maya");
    expect(input(doc, "[autocomplete='family-name']").value).toBe("Raman");
    expect(input(doc, "[autocomplete='email']").value).toBe("maya.raman@example.com");
    expect(input(doc, "[autocomplete='tel']").value).toBe("4155550134");
    expect(r.items.filter((i) => i.key === "resume")).toHaveLength(1);
    expect(r.items.some((i) => /recaptcha|additional files/i.test(i.label))).toBe(false);
  });

  it("reads 'Next →' as the button that moves on", () => {
    const doc = inline(`<form><input name="a"><button type="button" aria-label="Next">Next →</button></form>`);
    expect(findAdvanceButton(doc)).toMatchObject({ kind: "next" });
  });
});

describe("SAP SuccessFactors quick apply (real form markup)", () => {
  const url = "https://career5.successfactors.eu/careers?company=schaeffler";
  // Run as a candidate who lets Kestrel tick acknowledgements: the cookie switches must still be left alone.
  let doc: Document;
  let r: FillReport;
  beforeAll(async () => { doc = load("successfactors", url); r = await runAutofill({ doc, profile: { ...profile, standing: { ...profile.standing, acknowledge: "yes" } }, answers }); }, 180_000);

  it("fills the candidate's details and never the password", () => {
    expect(r.ats.id).toBe("successfactors");
    expect(input(doc, "[name='fbclc_userName']").value).toBe("maya.raman@example.com");
    expect(input(doc, "[name='fbclc_emailConf']").value).toBe("maya.raman@example.com");
    expect(input(doc, "[name='fbclc_fName']").value).toBe("Maya");
    expect(input(doc, "[name='fbclc_lName']").value).toBe("Raman");
    expect(input(doc, "[name='tor__fcellPhone']").value).toBe("4155550134");
    expect(input(doc, "[name='tor__fcity']").value).toBe("San Francisco");
    expect(input(doc, "[name='tor__fzip']").value).toBe("94107");
    expect(input(doc, "[name='fbclc_pwd']").value).toBe("");
    expect(input(doc, "[name='fbclc_pwdConf']").value).toBe("");
    // The form creates an account as it goes: that part is the candidate's.
    expect(detectGate(doc, "successfactors")?.kind).toBe("password");
  });

  it("answers its screening questions from the profile", () => {
    expect(find(r, /18 years or older/)).toMatchObject({ key: "over_18", status: "filled", value: "Yes" });
    expect(find(r, /require sponsorship for employment visa/)).toMatchObject({ status: "filled", value: "No" });
    expect(find(r, /Country\/Region of Residence/)).toMatchObject({ key: "country", status: "filled" });
    // "No Selection" was pre-checked: that is not an answer, so the profile's is used.
    expect(find(r, /^Gender/)).toMatchObject({ status: "filled", value: "Female" });
  });

  it("ignores the language picker and never touches cookie consents", () => {
    expect(r.items.some((i) => /English US|cookie/i.test(i.label))).toBe(false);
    for (const box of Array.from(doc.querySelectorAll<HTMLInputElement>("input[type='checkbox']"))) {
      if (/cookie/i.test(`${box.name} ${box.id} ${box.closest("label")?.textContent ?? ""}`)) expect(box.checked).toBe(false);
    }
  });
});

describe("Taleo Business Edition (real form markup)", () => {
  it("names the step, fills plain fields and leaves the account password alone", async () => {
    const doc = load("taleo-tbe", "https://phg.tbe.taleo.net/phg02/ats/careers/v2/applyRequisition?org=CAREUSA&cws=52&rid=8028");
    const r = await runAutofill({ doc, profile, answers });
    expect(r.ats.id).toBe("taleo");
    expect(r.step).toMatch(/Register/);
    expect(find(r, /^Legal First Name/)).toMatchObject({ status: "filled", value: "Maya" });
    expect(find(r, /^Legal Last Name/)).toMatchObject({ status: "filled", value: "Raman" });
    expect(find(r, /^Country$/)).toMatchObject({ key: "country", status: "filled" });
    for (const p of Array.from(doc.querySelectorAll<HTMLInputElement>("input[type='password']"))) expect(p.value).toBe("");
    expect(detectGate(doc, "taleo")).not.toBeNull();
    // An e-signature is an acknowledgement: left to the candidate unless they have said otherwise.
    expect(find(r, /^Candidate eSignature$/)).toMatchObject({ key: "acknowledgement", status: "needs_you" });
  });
});

describe("UKG Ready (real form markup)", () => {
  it("fills the dialog, not the job list behind it", async () => {
    const doc = load("ukg-ready", "https://secure5.saashr.com/ta/OESG20.careers?CareersSearch");
    const r = await runAutofill({ doc, profile, answers });
    expect(r.ats.id).toBe("ukg");
    expect(r.items.some((i) => /page number/i.test(i.label))).toBe(false);
    expect(input(doc, "[data-test='first_name--form-control__tag']").value).toBe("Maya");
    expect(input(doc, "[data-test='last_name--form-control__tag']").value).toBe("Raman");
    expect(input(doc, "[data-test='email--form-control__tag']").value).toBe("maya.raman@example.com");
  });
});

describe("Workday (a live tenant's markup, captured in a supervised run)", () => {
  const url = "https://nvidia.wd5.myworkdayjobs.com/en-US/NVIDIAExternalCareerSite/job/US-CA-Santa-Clara/Senior-Engineer_JR1/apply/applyManually";

  it("reads the step from a progress bar that carries two labels, and finds Save and Continue", () => {
    const doc = load("workday-my-information", url);
    expect(detectAts(doc.defaultView!.location, doc).id).toBe("workday");
    expect(currentStep(doc, "workday")).toBe("My Information");
    expect(currentStep(load("workday-my-experience", url), "workday")).toBe("My Experience");
    expect(findAdvanceButton(doc)).toMatchObject({ kind: "next" });
  });

  it("knows the Review page's button is Submit, which only Autopilot in submit mode may press", () => {
    const doc = load("workday-review", url);
    expect(currentStep(doc, "workday")).toBe("Review");
    expect(findAdvanceButton(doc)).toMatchObject({ kind: "submit" });
  });

  it("sees thirteen questions on My Information and none of the page's furniture", async () => {
    const r = await plan(load("workday-my-information", url));
    expect(r.items.map((i) => i.label)).toEqual([
      "How Did You Hear About Us?", "Have you previously worked for NVIDIA as an employee or contractor?", "Country", "First Name", "Last Name",
      "Address Line 1", "City", "State", "Postal Code", "Phone Device Type", "Country Phone Code", "Phone Number", "Phone Extension",
    ]);
    // Not the value box behind each dropdown, not the site's Settings menu, not the unlabelled text-message box.
    expect(r.items.some((i) => /^[0-9a-f]{20,}$/.test(i.value ?? ""))).toBe(false);
    expect(find(r, /^How Did You Hear/)).toMatchObject({ kind: "multiselect", key: "how_heard", required: true });
    expect(find(r, /^Phone Device Type$/)).toMatchObject({ kind: "listbox_button", key: "phone_type", required: true });
    expect(find(r, /^Country Phone Code$/)).toMatchObject({ status: "kept", value: "United States of America (+1)" });
    expect(find(r, /previously worked for NVIDIA/)).toMatchObject({ kind: "radio", key: "previous_employee", status: "suggested", suggestion: "No" });
    expect(r.items.filter((i) => i.key === "previous_employee")).toHaveLength(1);
  });

  it("gives each work and education block its own entry from the profile", async () => {
    const r = await plan(load("workday-my-experience", url));
    const of = (section: string, key: string) => r.items.find((i) => i.section === section && i.key === key);
    expect(of("Work Experience 1", "exp_title")).toMatchObject({ suggestion: "Senior Product Manager" });
    expect(of("Work Experience 1", "exp_company")).toMatchObject({ suggestion: "Northwind Labs" });
    expect(of("Work Experience 2", "exp_title")).toMatchObject({ suggestion: "Product Manager" });
    expect(of("Work Experience 2", "exp_company")).toMatchObject({ suggestion: "Contoso Cloud" });
    expect(of("Education 1", "edu_school")).toMatchObject({ suggestion: "Stanford University" });
    expect(of("Education 2", "edu_school")).toMatchObject({ suggestion: "University of Illinois Urbana-Champaign" });
  });

  it("treats 'I currently work here' as one box per job, and an empty date as empty", async () => {
    const r = await plan(load("workday-my-experience", url));
    const current = r.items.filter((i) => i.key === "exp_current");
    expect(current.map((i) => [i.kind, i.section])).toEqual([["checkbox", "Work Experience 1"], ["checkbox", "Work Experience 2"]]);
    expect(r.items.some((i) => i.kind === "checkbox_group")).toBe(false);
    // "MM" and "YYYY" are placeholders the widget announces, not a date someone entered.
    const from = r.items.find((i) => i.section === "Work Experience 1" && i.key === "exp_start")!;
    expect(from).toMatchObject({ kind: "date_parts", status: "suggested", suggestion: "2022-03", required: true });
    // The job the candidate still holds has no end date.
    expect(r.items.some((i) => i.section === "Work Experience 1" && i.key === "exp_end")).toBe(false);
    expect(r.items.find((i) => i.section === "Work Experience 2" && i.key === "exp_end")).toMatchObject({ suggestion: "2022-02" });
  });

  it("answers the sponsorship question as sponsorship, though it never says the word", async () => {
    const r = await plan(load("workday-application-questions", url));
    expect(find(r, /^Are you legally authorized to work/)).toMatchObject({ key: "work_authorization", status: "suggested", suggestion: "Yes" });
    // A live run answered this "Yes" while it was read as an authorization question. The profile says no sponsorship is needed.
    expect(find(r, /^Will you require employer support to obtain or maintain authorization/)).toMatchObject({ key: "sponsorship", status: "suggested", suggestion: "No", sensitive: true });
  });

  it("answers self-identification from the profile and leaves the terms box to the candidate", async () => {
    const doc = load("workday-voluntary-disclosures", url);
    const r = await plan(doc);
    expect(find(r, /^What is your gender\?$/)).toMatchObject({ key: "gender", status: "suggested", suggestion: "Female" });
    expect(find(r, /^What is your ethnicity\?$/)).toMatchObject({ key: "race", status: "suggested" });
    expect(find(r, /protected veterans/)).toMatchObject({ key: "veteran", status: "suggested" });
    expect(find(r, /^By selecting the checkbox, you agree to our Terms/)).toMatchObject({ key: "acknowledgement", status: "needs_you", required: true });
    expect(findAdvanceButton(doc)).toMatchObject({ kind: "next" });
  });
});

describe("Paylocity (real form markup, step 1 of 4)", () => {
  const url = "https://recruiting.paylocity.com/Recruiting/Jobs/Apply/4287414";
  const at = (doc: Document, id: string) => doc.getElementById(id) as HTMLInputElement;
  // Its State and text-message lists are custom dropdowns, which jsdom cannot open: fill once and share the result.
  let doc: Document;
  let r: FillReport;
  beforeAll(async () => { doc = load("paylocity", url); r = await runAutofill({ doc, profile, answers }); }, 120_000);

  it("knows the step and which button moves on", () => {
    const fresh = load("paylocity", url);
    expect(currentStep(fresh, "paylocity")).toBe("Step 1 of 4");
    expect(findAdvanceButton(fresh)).toMatchObject({ kind: "next" });
  });

  it("fills the contact fields and types the address rather than picking a suggestion", () => {
    expect(r.ats.id).toBe("paylocity");
    expect(at(doc, "info.firstName").value).toBe("Maya");
    expect(at(doc, "info.lastName").value).toBe("Raman");
    expect(at(doc, "info.email").value).toBe("maya.raman@example.com");
    expect(at(doc, "info.cellPhone").value).toBe("4155550134");
    expect(at(doc, "public-site-address-address-1").value).toBe("500 Example Street");
    expect(at(doc, "public-site-address-city").value).toBe("San Francisco");
    expect(at(doc, "public-site-address-zip").value).toBe("94107");
    expect(find(r, /^Address Line 1$/)).toMatchObject({ key: "address", kind: "combobox", status: "filled" });
  });

  it("reads '(required)' and '(optional)' as markers, not as part of the question", async () => {
    const p = await plan(load("paylocity", url));
    expect(find(p, /^First Name$/).required).toBe(true);
    expect(find(p, /^Mobile Number$/).required).toBe(false);
    expect(find(p, /^Address Line 2$/).required).toBe(false);
    expect(p.items.some((i) => /\((required|optional)\)/i.test(i.label))).toBe(false);
  });

  it("labels a dropdown by its question, not by the value it shows", async () => {
    const p = await plan(load("paylocity", url));
    expect(find(p, /^Country$/)).toMatchObject({ key: "country", status: "kept", value: "United States" });
    expect(find(p, /^State$/)).toMatchObject({ key: "state", kind: "combobox", required: true, status: "suggested", suggestion: "California" });
    expect(find(p, /permission to text you/)).toMatchObject({ key: "marketing_consent", required: true, status: "suggested", suggestion: "No" });
  });

  it("answers 'How did you hear about us?' with the same source under the form's own name", () => {
    expect(find(r, /^How did you hear about us\?$/)).toMatchObject({ key: "how_heard", status: "filled", value: "Company Website" });
    expect(Array.from(doc.querySelectorAll<HTMLInputElement>("input[name='info.howDidYouHearAboutUs']")).filter((x) => x.checked)).toHaveLength(1);
  });

  it("sees one resume slot and leaves the county to the candidate", () => {
    expect(r.items.filter((i) => i.key === "resume" && i.kind === "file")).toHaveLength(1);
    expect(find(r, /^County$/)).toMatchObject({ status: "unanswered", required: true });
    expect(at(doc, "public-site-address-county").value).toBe("");
  });
});

describe("JazzHR (real form markup)", () => {
  const url = "https://activeminds.applytojob.com/apply/7Nxo8aMBNW/Marketing-Manager";

  it("fills the contact fields and leaves the employer's essays to the candidate", async () => {
    const doc = load("jazzhr", url);
    const r = await runAutofill({ doc, profile, answers });
    expect(r.ats.id).toBe("jazzhr");
    expect(input(doc, "#resumator-firstname-value").value).toBe("Maya");
    expect(input(doc, "#resumator-lastname-value").value).toBe("Raman");
    expect(input(doc, "#resumator-email-value").value).toBe("maya.raman@example.com");
    expect(input(doc, "#resumator-phone-value").value).toBe("4155550134");
    expect(input(doc, "#resumator-linkedin-value").value).toBe(profile.basics.linkedin);
    expect(find(r, /^First Name$/).required).toBe(true);
    // No asterisk on its label: the form's wrapper holding every field must not make it required.
    expect(find(r, /^LinkedIn Profile URL/).required).toBe(false);
    expect(r.items.filter((i) => i.kind === "textarea" && i.key === "custom").every((i) => i.status !== "filled")).toBe(true);
    expect(r.items.some((i) => i.label === "" || /captcha/i.test(i.label))).toBe(false);
    expect(r.stats.failed).toBe(0);
  });

  it("finds the Submit control although it is a link", () => {
    expect(findAdvanceButton(load("jazzhr", url))).toMatchObject({ kind: "submit" });
    // A link that only says "Apply" (a job page's header) is never one.
    expect(findAdvanceButton(inline(`<form><input name="a"><a href="#">Apply</a></form>`))).toBeNull();
  });
});

describe("Teamtailor (real form markup)", () => {
  const url = "https://career.teamtailor.com/jobs/7538468-mid-market-account-executive-chicago";
  let doc: Document;
  let r: FillReport;
  beforeAll(async () => { doc = load("teamtailor", url); r = await runAutofill({ doc, profile, answers }); }, 120_000);

  it("fills the candidate's details and gives a lone address box the whole address", () => {
    expect(r.ats.id).toBe("teamtailor");
    expect(input(doc, "#candidate_first_name").value).toBe("Maya");
    expect(input(doc, "#candidate_last_name").value).toBe("Raman");
    expect(input(doc, "#candidate_email").value).toBe("maya.raman@example.com");
    expect(input(doc, "#candidate_phone").value).toMatch(/415.?555.?0134$/);
    expect(input(doc, "#candidate_location").value).toBe("500 Example Street, San Francisco, California 94107");
    expect(find(r, /authorized to work/i)).toMatchObject({ status: "filled", value: "Yes", sensitive: true });
  });

  it("drops the screen-reader 'Required' from every label", () => {
    expect(r.items.some((i) => /required/i.test(i.label))).toBe(false);
    expect(find(r, /^First name$/).required).toBe(true);
    expect(find(r, /^Address$/).required).toBe(false);
  });

  it("leaves consents to the candidate and text messages off, as the profile says", () => {
    expect(find(r, /^By submitting this application, I confirm/)).toMatchObject({ key: "acknowledgement", status: "needs_you", required: true });
    expect(input(doc, "#candidate_consent_given").checked).toBe(false);
    expect(input(doc, "#candidate_consent_given_future_jobs").checked).toBe(false);
    expect(find(r, /recruiting-related communication via SMS/)).toMatchObject({ key: "marketing_consent", status: "kept" });
    expect(input(doc, "#candidate_consent_given_sms").checked).toBe(false);
  });

  it("does not answer a yes/no about where the candidate is based from their city, and ignores the video upload", () => {
    expect(find(r, /^Are you based in Chicago\?$/)).toMatchObject({ kind: "radio", status: "unanswered" });
    expect(r.items.some((i) => /video/i.test(i.label))).toBe(false);
    expect(r.items.filter((i) => i.key === "resume")).toHaveLength(1);
    expect(findAdvanceButton(load("teamtailor", url))).toMatchObject({ kind: "submit" });
  });
});

describe("Recruitee (real form markup)", () => {
  const url = "https://timedoctor.recruitee.com/o/lifecycle-marketing-manager/c/new";

  it("fills what the profile holds and picks the country from a long list of radios", async () => {
    const doc = load("recruitee", url);
    const r = await runAutofill({ doc, profile, answers });
    expect(r.ats.id).toBe("recruitee");
    expect(input(doc, "[name='candidate.name']").value).toBe("Maya Raman");
    expect(input(doc, "[name='candidate.email']").value).toBe("maya.raman@example.com");
    expect(find(r, /^What country will you work from mainly\?$/)).toMatchObject({ key: "country", status: "filled", value: "United States" });
    expect(find(r, /expected ANNUAL salary/)).toMatchObject({ key: "salary", status: "filled", value: "190000" });
    expect(r.stats.failed).toBe(0);
  });

  it("does not mistake a question about the current role for the job title", async () => {
    const r = await plan(load("recruitee", url));
    expect(find(r, /^How are you using AI in your current role\?$/)).toMatchObject({ key: "custom", kind: "checkbox_group", status: "unanswered" });
    // "Send" is this form's Submit.
    expect(findAdvanceButton(load("recruitee", url))).toMatchObject({ kind: "submit" });
  });
});

describe("Breezy HR (real form markup)", () => {
  const url = "https://sourcefit.breezy.hr/p/f657a2173710-aba-authorization-specialist/apply";

  it("fills the form, writes the whole address into its one address box and leaves the bot trap empty", async () => {
    const doc = load("breezy", url);
    const r = await runAutofill({ doc, profile, answers });
    expect(r.ats.id).toBe("breezy");
    expect(input(doc, "[name='cName']").value).toBe("Maya Raman");
    expect(input(doc, "[name='cEmail']").value).toBe("maya.raman@example.com");
    expect(input(doc, "[name='cPhoneNumber']").value).toBe("4155550134");
    expect(input(doc, "#fullAddress").value).toBe("500 Example Street, San Francisco, California 94107");
    expect(input(doc, "[name='cSalary']").value).toBe("190000");
    expect(input(doc, "#hp_7f2b").value).toBe("");
    expect(r.items.some((i) => /hp_/i.test(i.label))).toBe(false);
    expect(r.items.find((i) => i.key === "resume")).toMatchObject({ kind: "file", required: true });
    expect(r.stats.failed).toBe(0);
    expect(findAdvanceButton(doc)).toMatchObject({ kind: "submit" });
  });

  it("skips a bot trap even when nothing hides it", async () => {
    const doc = inline(`<form><label for="n">Full name</label><input id="n" name="name"><label for="e">Email</label><input id="e" name="email">
      <label for="hp_7f2b"></label><input id="hp_7f2b" name="hp_7f2b" tabindex="-1" autocomplete="hp-4f3c9a"></form>`);
    await runAutofill({ doc, profile, answers });
    expect(input(doc, "#hp_7f2b").value).toBe("");
  });
});

describe("Personio (real form markup)", () => {
  const url = "https://clark.jobs.personio.de/job/2415353/apply";

  it("fills the form and reads each field's own required marker", async () => {
    const doc = load("personio", url);
    const r = await runAutofill({ doc, profile, answers });
    expect(r.ats.id).toBe("personio");
    expect(input(doc, "#field-first_name").value).toBe("Maya");
    expect(input(doc, "#field-last_name").value).toBe("Raman");
    expect(input(doc, "#field-email").value).toBe("maya.raman@example.com");
    expect(input(doc, "#field-phone").value).toBe("4155550134");
    expect(input(doc, "#field-salary_expectations").value).toBe("190000");
    expect(find(r, /^Available from$/)).toMatchObject({ key: "start_date", status: "filled", required: true });
    // "Name*" stands over First and Last; Phone has no asterisk; "Other (Optional)" is not surfaced at all.
    expect(find(r, /^First$/).required).toBe(true);
    expect(find(r, /^Phone$/).required).toBe(false);
    expect(r.items.some((i) => /\*|\(required\)/i.test(i.label))).toBe(false);
    expect(r.items.filter((i) => i.kind === "file")).toHaveLength(1);
    expect(r.items.find((i) => i.key === "resume")).toMatchObject({ required: true });
  });

  it("does not pick an office the candidate does not live near, and sees Submit switched off until the form is complete", async () => {
    const doc = load("personio", url);
    const r = await runAutofill({ doc, profile, answers });
    expect(find(r, /^Location$/)).toMatchObject({ kind: "select", status: "unanswered", required: true });
    expect((doc.querySelector("#field-custom_attribute_4090194") as HTMLSelectElement).value).toBe("");
    expect(findAdvanceButton(doc)).toMatchObject({ kind: "submit", disabled: true });
  });
});

describe("finding the question", () => {
  it("does not take a widget's own aria-label for the question", async () => {
    const doc = inline(`<form><label for="n">Full name</label><input id="n" name="name">
      <div><p>Which office would you work from?</p><div><input role="combobox" aria-label="Search" placeholder="Search" name="x9"></div></div></form>`);
    const r = await plan(doc);
    expect(find(r, /Which office/)).toMatchObject({ kind: "combobox" });
    expect(r.items.some((i) => i.label === "Search")).toBe(false);
  });

  it("does not borrow the label of the field next door", async () => {
    const doc = inline(`<form><div><label for="a">Email</label><input id="a" name="email"></div>
      <div><label>Portfolio<input type="url" name="p"></label></div>
      <div><div role="radiogroup"><input type="radio" name="q" value="y" aria-labelledby="ly"><span id="ly">Yes</span><input type="radio" name="q" value="n" aria-labelledby="ln"><span id="ln">No</span></div></div></form>`);
    const r = await plan(doc);
    expect(r.items.filter((i) => /portfolio/i.test(i.label))).toHaveLength(1);
    expect(r.items.some((i) => i.kind === "radio" && /portfolio|email/i.test(i.label))).toBe(false);
  });

  it("spots a dialling-code list by what is in it", async () => {
    const codes = ["+1 CA", "+1 US", "+33 FR", "+44 GB", "+49 DE", "+91 IN"].map((c) => `<option>${c}</option>`).join("");
    const doc = inline(`<form><label for="p">Phone</label><select name="cc" aria-label="Select"><option value="">Select</option>${codes}</select><input id="p" name="phone" type="tel"></form>`);
    const r = await runAutofill({ doc, profile, answers });
    expect(r.items.find((i) => i.key === "phone_country")).toMatchObject({ status: "filled", value: "+1 US" });
    expect(input(doc, "[name='phone']").value).toBe("4155550134");
  });

  it("never takes its answer from the list of the dropdown next door", async () => {
    // A list that is closing can flicker back onto the screen while the next dropdown is being opened
    // (SuccessFactors). Its rows belong to the control that names it, whatever is on screen.
    const doc = inline(`<form><div>
      <div><input role="combobox" aria-label="Will you relocate for this role?" aria-owns="l1" value="Yes"><ul id="l1" role="listbox" hidden><li role="option">Yes</li><li role="option">No</li></ul></div>
      <div><input role="combobox" aria-label="Veteran Status" aria-owns="l2" aria-required="true"><ul id="l2" role="listbox" hidden><li role="option">I am a veteran</li><li role="option">I am not a veteran</li></ul></div>
    </div></form>`);
    const neighbour = doc.getElementById("l1")!;
    let clicked = false;
    neighbour.addEventListener("click", () => { clicked = true; });
    input(doc, "[aria-owns='l2']").addEventListener("mousedown", () => { neighbour.hidden = false; });
    const r = await runAutofill({ doc, profile, answers });
    expect(clicked).toBe(false);
    expect(find(r, /^Veteran Status$/)).toMatchObject({ key: "veteran", status: "needs_you" });
  });

  it("never fills a field built to trap bots", async () => {
    const doc = inline(`<form><label for="n">Full name</label><input id="n" name="name"><label for="e">Email</label><input id="e" name="email">
      <label for="h">Please leave this field blank</label><input id="h" name="website_hp"><input name="honey-pot" aria-label="Company"></form>`);
    const r = await runAutofill({ doc, profile, answers });
    expect(input(doc, "#h").value).toBe("");
    expect(input(doc, "[name='honey-pot']").value).toBe("");
    expect(r.items).toHaveLength(2);
  });
});

describe("Greenhouse: the education block (real form markup)", () => {
  const load = () => new JSDOM(readFileSync(fileURLToPath(new URL("./fixtures/greenhouse-education.html", import.meta.url)), "utf8"), { url: "https://job-boards.greenhouse.io/embed/job_app?for=acme&token=1", pretendToBeVisual: true }).window.document;
  const dated = ProfileSchema.parse({ ...profile, education: [{ ...profile.education[0], startDate: "2017-09", endDate: "2019-06" }, profile.education[1]], extras: { ...profile.extras, earliestStart: "2026-11-16" } });

  it("reads the block's dates as the degree's, never as the day the candidate can start work", async () => {
    const r = await runAutofill({ doc: load(), profile: dated, answers, company: "Acme", write: false });
    const by = (label: RegExp) => r.items.find((i) => label.test(i.label))!;
    expect(by(/^School/)).toMatchObject({ key: "edu_school", suggestion: "Stanford University" });
    expect(by(/^Degree/)).toMatchObject({ key: "edu_degree" });
    expect(by(/^Discipline/)).toMatchObject({ key: "edu_field", suggestion: "Business Administration" });
    for (const label of [/^Start date month/, /^Start date year/]) expect(by(label)).toMatchObject({ key: "edu_start", section: "Education 1" });
    for (const label of [/^End date month/, /^End date year/]) expect(by(label)).toMatchObject({ key: "edu_end", section: "Education 1" });
    // The availability date in the profile is 2026: none of it may appear in the education block.
    for (const i of r.items.filter((x) => x.section === "Education 1")) expect(`${i.suggestion ?? ""} ${i.value ?? ""}`).not.toContain("2026");
  });

  it("types the year into its own box", async () => {
    const doc = load();
    // Only the two year boxes: the lists beside them need the page's own script to open, which a fixture does not have.
    const years = [doc.getElementById("start-year--0")!, doc.getElementById("end-year--0")!];
    for (const y of years) {
      const r = await runAutofill({ doc, root: y.parentElement!, profile: dated, answers, company: "Acme" });
      expect(r.items).toHaveLength(1);
      expect(r.items[0]).toMatchObject({ status: "filled", section: "Education 1" });
    }
    expect(years.map((y) => (y as HTMLInputElement).value)).toEqual(["2017", "2019"]);
  });
});

describe("Workday's number questions", () => {
  it("gets one figure, not a range it would squeeze into 150000200000 (Evolent, 30 Oct 2026)", async () => {
    const doc = inline(`<div data-automation-id="applyFlowPage"><div role="group" aria-labelledby="q"><div data-automation-id="formField-4b12"><fieldset><legend><span id="q">What is your desired annual compensation (USD)?</span></legend><div><div><input type="text" id="primaryQuestionnaire--4b12" aria-required="true" aria-labelledby="q"></div></div></fieldset></div></div></div>`, "https://evolent.wd1.myworkdayjobs.com/en-US/External/job/X/apply/applyManually");
    const r = await runAutofill({ doc, profile, answers });
    expect(find(r, /desired annual compensation/i)).toMatchObject({ key: "salary", status: "filled" });
    expect(input(doc, "#primaryQuestionnaire--4b12").value).toMatch(/^\d{5,6}$/);
  });
});
