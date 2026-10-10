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
   * verified  — fill drivers exercised against the vendor's real markup
   * modeled   — built from documented selectors and a behavioural simulator
   * heuristic — generic label-driven engine only
   * blocked   — we deliberately do not automate this site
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
    id: "workday", name: "Workday", tier: "modeled",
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
    dom: "oc-apply-form, spl-form-field, [data-test='apply-form']",
  },
  {
    id: "oracle", name: "Oracle Recruiting", tier: "heuristic",
    hosts: [/(^|\.)oraclecloud\.com$/],
    matches: ["https://*.oraclecloud.com/hcmUI/CandidateExperience/*"],
    path: /hcmUI\/CandidateExperience/,
  },
  {
    id: "taleo", name: "Taleo", tier: "heuristic",
    hosts: [/(^|\.)taleo\.net$/],
    matches: ["https://*.taleo.net/*"],
  },
  {
    id: "successfactors", name: "SAP SuccessFactors", tier: "heuristic",
    hosts: [/(^|\.)successfactors\.(com|eu)$/, /(^|\.)sapsf\.(com|eu|cn)$/],
    matches: ["https://*.successfactors.com/*", "https://*.successfactors.eu/*", "https://*.sapsf.com/*", "https://*.sapsf.eu/*"],
  },
  {
    id: "workable", name: "Workable", tier: "heuristic",
    hosts: [/^apply\.workable\.com$/],
    matches: ["https://apply.workable.com/*"],
  },
  {
    id: "bamboohr", name: "BambooHR", tier: "heuristic",
    hosts: [/(^|\.)bamboohr\.com$/],
    matches: ["https://*.bamboohr.com/careers/*", "https://*.bamboohr.com/jobs/*"],
  },
  {
    id: "jobvite", name: "Jobvite", tier: "heuristic",
    hosts: [/^jobs\.jobvite\.com$/, /(^|\.)jobvite\.com$/],
    matches: ["https://jobs.jobvite.com/*"],
  },
  {
    id: "adp", name: "ADP", tier: "heuristic",
    hosts: [/^workforcenow\.adp\.com$/, /^myjobs\.adp\.com$/, /^recruiting\d*\.adp\.com$/],
    matches: ["https://workforcenow.adp.com/*", "https://myjobs.adp.com/*"],
  },
  {
    id: "ukg", name: "UKG", tier: "heuristic",
    hosts: [/(^|\.)ultipro\.com$/, /(^|\.)ukg\.(com|net)$/],
    matches: ["https://*.ultipro.com/*"],
  },
  {
    id: "rippling", name: "Rippling", tier: "heuristic",
    hosts: [/^ats\.rippling\.com$/],
    matches: ["https://ats.rippling.com/*"],
  },
  {
    id: "paylocity", name: "Paylocity", tier: "heuristic",
    hosts: [/^recruiting\.paylocity\.com$/],
    matches: ["https://recruiting.paylocity.com/*"],
  },
  {
    id: "dayforce", name: "Dayforce", tier: "heuristic",
    hosts: [/(^|\.)dayforcehcm\.com$/],
    matches: ["https://*.dayforcehcm.com/*"],
  },
  {
    id: "jazzhr", name: "JazzHR", tier: "heuristic",
    hosts: [/(^|\.)applytojob\.com$/],
    matches: ["https://*.applytojob.com/*"],
  },
  {
    id: "teamtailor", name: "Teamtailor", tier: "heuristic",
    hosts: [/(^|\.)teamtailor\.com$/],
    matches: ["https://*.teamtailor.com/*"],
  },
  {
    id: "recruitee", name: "Recruitee", tier: "heuristic",
    hosts: [/(^|\.)recruitee\.com$/],
    matches: ["https://*.recruitee.com/*"],
  },
  {
    id: "breezy", name: "Breezy HR", tier: "heuristic",
    hosts: [/(^|\.)breezy\.hr$/],
    matches: ["https://*.breezy.hr/*"],
  },
  {
    id: "personio", name: "Personio", tier: "heuristic",
    hosts: [/\.jobs\.personio\.(com|de)$/],
    matches: ["https://*.jobs.personio.com/*", "https://*.jobs.personio.de/*"],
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
