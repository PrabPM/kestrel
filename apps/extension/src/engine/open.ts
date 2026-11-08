import type { AtsId } from "./ats";
import { inOwnUi, isHidden, text } from "./dom";

/**
 * A posting is not always its application form: on some systems the form only appears once the
 * posting's own "Apply" is pressed (BambooHR draws it in place, SmartRecruiters and Workday move to
 * another page). This finds that control. It is used by Autopilot alone, after it has looked for a
 * form and found none, and it is pressed once.
 *
 * It must never be a form's submit button, and never a shortcut that hands the application to
 * another service ("Apply with LinkedIn", "Easy Apply with Indeed").
 */
const KNOWN: Partial<Record<AtsId, string>> = {
  bamboohr: "button[data-bi-id='careers-site-apply-button']",
  smartrecruiters: "a#st-apply, a[data-test='topbar-apply-button'], button[data-test='footer-apply-button']",
  workday: "a[data-automation-id='adventureButton'], a[data-automation-id='applyManually']",
  teamtailor: "a.careersite-button[href*='/applications/new'], button.careersite-button[data-action*='form-overlay']",
  jobvite: "a.jv-button-apply, a.jv-button[href$='/apply']",
  recruitee: "a[href$='/c/new']",
  breezy: "a.apply.button, a[href$='/apply'].button",
  personio: "a[href*='/apply']",
  dayforce: "[test-id='apply-button'], [test-id='job-detail-apply-button']",
  // UKG Pro draws its buttons as custom elements.
  ukg: "[data-automation='apply-now-button'], ukg-button.apply-now-button",
  icims: "a.iCIMS_ApplyOnlineButton, a[title='Apply for this job online'], .iCIMS_JobOptions a.iCIMS_PrimaryButton",
  successfactors: "button[id^='applyButton'], a[id^='applyButton'], #applyButton, a.applyButton, button[id*='applyBtn' i]",
  oracle: "button[data-qa='applyButton'], .job-details__apply-button, apply-button button",
  adp: "#recruitment_jobDescription_apply, button[id*='apply' i]",
};

const LABEL = /^(apply|apply now|apply here|apply today|apply online|apply manually|apply (for|to) (this|the) (job|position|role|opening|vacancy)|apply for job|i'?m interested|start (your |my )?application|begin (your |my )?application|bewerben|jetzt bewerben|postuler|solliciteer)$/i;
const ELSEWHERE = /linkedin|indeed|seek|xing|glassdoor|ziprecruiter|facebook|google/i;

const label = (b: HTMLElement) => ((b as HTMLInputElement).value || text(b) || b.getAttribute("aria-label") || b.getAttribute("title") || "").replace(/^[\s←‹«<]+|[\s→›»>!.]+$/g, "").trim();

function usable(b: HTMLElement, known = false): boolean {
  if (inOwnUi(b) || isHidden(b) || !b.getClientRects().length) return false;
  if ((b as HTMLButtonElement).disabled || b.getAttribute("aria-disabled") === "true") return false;
  const href = b.getAttribute("href") || "";
  if (/^(mailto|tel):/i.test(href)) return false;
  if (ELSEWHERE.test(`${label(b)} ${href} ${b.className} ${b.id}`)) return false;
  // A button inside a form that already has fields is that form's own control, not a way to reach it.
  // (A system's own Apply button, found by its hook, is exempt: SuccessFactors wraps its whole page in one form.)
  const form = b.closest("form");
  if (!known && form && form.querySelectorAll("input:not([type='hidden']):not([type='submit']):not([type='button']), textarea, select").length >= 2) return false;
  return true;
}

/** The system's own Apply control, by its hook: when this is on the page, the page is a posting and the form is behind it. */
export function knownApplyControl(doc: Document, ats: AtsId): HTMLElement | null {
  const known = KNOWN[ats];
  return known ? Array.from(doc.querySelectorAll<HTMLElement>(known)).find((b) => usable(b, true)) ?? null : null;
}

/**
 * What Autopilot keeps in the page's session storage once it has pressed a posting's Apply, so the page that press
 * leads to does not press again. It names the try as well as the run: on Kestrel's Autopilot page every application
 * shares that storage for as long as the page is open, and a run tried again there found its first try's mark and never
 * pressed SmartRecruiters' "I'm interested" ("No application form was found" on open postings: Sportradar, Versant,
 * 8 Nov 2026). `attempt` is when the extension handed the run out; without one, the run alone (as before).
 */
export function pressMark(runId: string, attempt?: number): string {
  return attempt ? `${runId}@${attempt}` : runId;
}

export function findApplyControl(doc: Document, ats: AtsId): HTMLElement | null {
  const hit = knownApplyControl(doc, ats);
  if (hit) return hit;
  return Array.from(doc.querySelectorAll<HTMLElement>("a, button, [role='button'], input[type='button']")).find((b) => usable(b) && LABEL.test(label(b))) ?? null;
}
