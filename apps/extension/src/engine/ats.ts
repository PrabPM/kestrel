/**
 * ATS detection. Hostname first, DOM markers second (for forms embedded on a
 * company's own domain). The table also drives the manifest's host matches —
 * see build.mjs.
 */

export type AtsId =
  | "workday" | "greenhouse" | "lever" | "ashby" | "icims" | "smartrecruiters"
  | "oracle" | "taleo" | "successfactors" | "workable" | "bamboohr" | "jobvite"
  | "adp" | "ukg" | "rippling" | "paylocity" | "dayforce" | "jazzhr" | "teamtailor"
  | "recruitee" | "breezy" | "personio" | "linkedin" | "generic";

export interface AtsInfo {
  id: AtsId;
  name: string;
  /**
   * verified  — fill drivers exercised against the vendor's real markup, in fixtures and on live forms
   * modeled   — built from documented selectors and a behavioural simulator
   * heuristic — general engine; the real form sits behind a sign-in or bot check we do not pass
   * blocked   — we deliberately do not automate this site
   * (docs/ATS-SUPPORT.md says what each system's evidence is)
   */
  tier: "verified" | "modeled" | "heuristic" | "blocked";
  hosts: RegExp[];
  /** Match patterns for the manifest. */
  matches: string[];
  dom?: string;
  path?: RegExp;
}

export const ATS: AtsInfo[] = [
  {
    id: "workday", name: "Workday", tier: "verified",
    hosts: [/(^|\.)myworkdayjobs\.com$/, /(^|\.)myworkdaysite\.com$/, /(^|\.)workday\.com$/],
    matches: ["https://*.myworkdayjobs.com/*", "https://*.myworkdaysite.com/*"],
    dom: "[data-automation-id='progressBar'], [data-automation-id^='formField-'], [data-automation-id='applyFlowPage']",
  },
  {
    id: "greenhouse", name: "Greenhouse", tier: "verified",
    hosts: [/(^|\.)greenhouse\.io$/],
    matches: ["https://*.greenhouse.io/*"],
    dom: "form#application-form, form#application_form, #grnhse_app form, form.application--form",
  },
  {
    id: "lever", name: "Lever", tier: "verified",
    hosts: [/^jobs\.(eu\.)?lever\.co$/],
    matches: ["https://jobs.lever.co/*", "https://jobs.eu.lever.co/*"],
    dom: "form#application-form[action*='lever'], .application-form .application-question",
  },
  {
    id: "ashby", name: "Ashby", tier: "verified",
    hosts: [/^jobs\.ashbyhq\.com$/],
    matches: ["https://jobs.ashbyhq.com/*"],
    dom: "[class*='ashby-application-form'], form [name^='_systemfield_']",
  },
  {
    id: "icims", name: "iCIMS", tier: "heuristic",
    hosts: [/(^|\.)icims\.com$/],
    matches: ["https://*.icims.com/*"],
    dom: "#icims_content_iframe, form.iCIMS_Forms, .iCIMS_MainWrapper",
  },
  {
    id: "smartrecruiters", name: "SmartRecruiters", tier: "heuristic",
    hosts: [/(^|\.)smartrecruiters\.com$/],
    matches: ["https://jobs.smartrecruiters.com/*", "https://careers.smartrecruiters.com/*"],
    dom: "oc-app-root, oc-oneclick-form, oc-apply-form, spl-form-field, [data-test='apply-form']",
  },
  {
    id: "oracle", name: "Oracle Recruiting", tier: "heuristic",
    hosts: [/(^|\.)oraclecloud\.com$/],
    matches: ["https://*.oraclecloud.com/hcmUI/CandidateExperience/*"],
    path: /hcmUI\/CandidateExperience/,
    // Employers also serve it from their own domain (careers.oracle.com/en/sites/…): these elements give it away.
    dom: "quick-email-verification-form, apply-flow-header, apply-flow, body[data-route^='job-details']",
  },
  {
    id: "taleo", name: "Taleo", tier: "heuristic",
    hosts: [/(^|\.)taleo\.net$/],
    matches: ["https://*.taleo.net/*"],
    dom: "form#ftlform, form#TBE_theForm, form#dialogTemplate-dialogForm, [class*='oracletaleocwsv2']",
  },
  {
    id: "successfactors", name: "SAP SuccessFactors", tier: "verified",
    hosts: [/(^|\.)successfactors\.(com|eu)$/, /(^|\.)sapsf\.(com|eu|cn)$/],
    matches: ["https://*.successfactors.com/*", "https://*.successfactors.eu/*", "https://*.sapsf.com/*", "https://*.sapsf.eu/*"],
    dom: "form#careerform[name='careerform']",
  },
  {
    id: "workable", name: "Workable", tier: "heuristic",
    hosts: [/^apply\.workable\.com$/],
    matches: ["https://apply.workable.com/*"],
  },
  {
    id: "bamboohr", name: "BambooHR", tier: "verified",
    hosts: [/(^|\.)bamboohr\.com$/],
    matches: ["https://*.bamboohr.com/careers/*", "https://*.bamboohr.com/jobs/*"],
    dom: "form#job-application-form [data-fabric-component], form#job-application-form .fab-Select",
  },
  {
    id: "jobvite", name: "Jobvite", tier: "verified",
    hosts: [/^jobs\.jobvite\.com$/, /(^|\.)jobvite\.com$/],
    matches: ["https://jobs.jobvite.com/*"],
    dom: "body.jv-page-apply, form[name='scopeData.applyForm'], [ng-controller='JVApply']",
  },
  {
    id: "adp", name: "ADP", tier: "heuristic",
    hosts: [/^workforcenow\.adp\.com$/, /^myjobs\.adp\.com$/, /^recruiting\d*\.adp\.com$/],
    matches: ["https://workforcenow.adp.com/*", "https://myjobs.adp.com/*"],
    dom: "#recruitment_content, cx-login-page",
  },
  {
    id: "ukg", name: "UKG", tier: "heuristic",
    // UKG Pro Recruiting lives on ultipro.com; UKG Ready (the smaller-company product) on saashr.com.
    hosts: [/(^|\.)ultipro\.com$/, /(^|\.)ukg\.(com|net)$/, /(^|\.)saashr\.com$/],
    matches: ["https://*.ultipro.com/*", "https://*.saashr.com/ta/*"],
    dom: "body.opportunitydetail-controller",
  },
  {
    id: "rippling", name: "Rippling", tier: "verified",
    hosts: [/^ats\.rippling\.com$/],
    matches: ["https://ats.rippling.com/*"],
    dom: "meta[property='og:site_name'][content='Rippling Recruiting']",
  },
  {
    id: "paylocity", name: "Paylocity", tier: "verified",
    // Some employers sit on a numbered host ("2000recruiting.paylocity.com").
    hosts: [/^\w*recruiting\.paylocity\.com$/],
    matches: ["https://recruiting.paylocity.com/*", "https://*.paylocity.com/Recruiting/Jobs/*"],
    dom: "#applicant-tracking [data-automation-id^='public-site-'], #applicant-tracking #pcty-wr-apply-info",
  },
  {
    id: "dayforce", name: "Dayforce", tier: "verified",
    hosts: [/(^|\.)dayforcehcm\.com$/],
    matches: ["https://*.dayforcehcm.com/*"],
    dom: "[test-id='manual-application-dayforce-jobs'], [test-id^='application-progress-step-']",
  },
  {
    id: "jazzhr", name: "JazzHR", tier: "verified",
    hosts: [/(^|\.)applytojob\.com$/],
    matches: ["https://*.applytojob.com/*"],
    // The product was called The Resumator, and its markup still is.
    dom: "form#form_submit_new_resume, input[name='resumator-firstname-value']",
  },
  {
    id: "teamtailor", name: "Teamtailor", tier: "verified",
    hosts: [/(^|\.)teamtailor\.com$/],
    matches: ["https://*.teamtailor.com/*"],
    // Most employers serve it from their own careers domain.
    dom: "form#job-application-form[data-controller*='careersite--'], [data-controller*='careersite--jobs--form-overlay']",
  },
  {
    id: "recruitee", name: "Recruitee", tier: "verified",
    hosts: [/(^|\.)recruitee\.com$/],
    matches: ["https://*.recruitee.com/*"],
    dom: "form#offer-application-form [name^='candidate.']",
  },
  {
    id: "breezy", name: "Breezy HR", tier: "verified",
    hosts: [/(^|\.)breezy\.hr$/],
    matches: ["https://*.breezy.hr/*"],
    dom: "body[class*='breezy-portal'], [ng-controller='PositionApplyViewCtrl'], form[ng-submit='apply()'] [ng-model='candidate.name']",
  },
  {
    id: "personio", name: "Personio", tier: "verified",
    hosts: [/\.jobs\.personio\.(com|de)$/],
    matches: ["https://*.jobs.personio.com/*", "https://*.jobs.personio.de/*"],
    dom: "form[class*='DynamicForm_formContainer'] [name='first_name']",
  },
  {
    // LinkedIn's terms prohibit extensions that automate activity on the site,
    // and it actively probes for them. We detect it only to say "not here".
    id: "linkedin", name: "LinkedIn", tier: "blocked",
    hosts: [/(^|\.)linkedin\.com$/],
    matches: [],
  },
];

export const GENERIC: AtsInfo = { id: "generic", name: "This site", tier: "heuristic", hosts: [], matches: [] };

export function detectAts(loc: { hostname: string; pathname: string }, doc?: Document): AtsInfo {
  const host = loc.hostname.toLowerCase();
  for (const a of ATS) {
    if (a.hosts.some((h) => h.test(host)) && (!a.path || a.path.test(loc.pathname))) return a;
  }
  if (doc) {
    for (const a of ATS) {
      if (a.dom && doc.querySelector(a.dom)) return a;
    }
  }
  return GENERIC;
}
