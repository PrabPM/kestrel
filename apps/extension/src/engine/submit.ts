import type { AtsId } from "./ats";
import { isHidden, text } from "./dom";

/**
 * The end of an application: did the page confirm it, and is a CAPTCHA waiting for the candidate. Used by Autopilot
 * (content/index.ts), which never presses a Submit twice on the strength of these: a page it cannot read as a
 * confirmation is reported as "no confirmation", for the candidate to check.
 */

/**
 * What a thank-you screen says. Besides the common wordings, two systems' own defaults (read from their scripts, 8 Nov 2026):
 * Workday's "Your application has successfully been submitted." and Oracle's "Thank you for your job application." /
 * "Thank you for submitting your job application.". Neither matched before, so those confirmations went unrecognised.
 * ("Your application is being submitted", Oracle's progress overlay, is not one.)
 */
export const CONFIRMATION =
  /thank you for applying|thanks for applying|thank you for (?:submitting )?your (?:job )?application\b|\bapplication (?:has |was )?(?:now )?(?:been )?(?:successfully )?(?:been )?(?:submitted|received|sent)\b|we('ve| have) received your (?:job )?application|successfully (applied|submitted)/i;

/** Thank-you screens a system marks itself (Ashby's success container: its words are each employer's). */
const MARKERS = "[data-automation-id='confirmationPage'], #application_confirmation, .application-confirmation, .ashby-application-form-success-container";

export interface ConfirmOptions {
  /** Submit was pressed in this run: a system's own after-submit page counts too (Oracle's My Applications). */
  pressed?: boolean;
  /** The page read as a thank-you before Kestrel pressed anything (an intro that thanks the candidate for applying): its words prove nothing. */
  ignoreText?: boolean;
}

const bodyText = (doc: Document) => ((doc.body as HTMLElement | null)?.innerText ?? doc.body?.textContent ?? "").slice(0, 30000);

export function confirmationShowing(doc: Document, ats: AtsId, o: ConfirmOptions = {}): boolean {
  if (doc.querySelector(MARKERS)) return true;
  if (ats === "workday") {
    // Workday ends an application on the careers site's home page, in a dialog: "Congratulations!" over the employer's own
    // message (or its default one), with the tab titled "Congratulations - …". Tempus ended there as "Filled. Review it
    // and submit" (8 Nov 2026): the page's "Search for Jobs page is loaded" was read as a refusal, and the home page as a form.
    if (/\bcongratulations\b/i.test(doc.title)) return true;
    // Words on a step still under way (a question that quotes them) are not the end of it.
    if (doc.querySelector("[data-automation-id='progressBarActiveStep']")) return false;
    const congrats = Array.from(doc.querySelectorAll<HTMLElement>("[data-automation-id='signInContent'] *, [role='dialog'] *"))
      .some((e) => !e.children.length && /^congratulations!?$/i.test(text(e)) && !isHidden(e));
    if (congrats) return true;
  }
  // Oracle takes a submitted application to the candidate's My Applications (/my-profile) and says "Thank you for your job
  // application." there for a few seconds only. Only after a press: a returning candidate can land there otherwise.
  if (ats === "oracle" && o.pressed && /\/my-profile\/?$/.test(doc.location?.pathname ?? "")) return true;
  if (o.ignoreText) return false;
  return CONFIRMATION.test(bodyText(doc));
}

/**
 * hCaptcha's own tick box, drawn and still unticked: its answer stays empty until the candidate ticks it. The invisible
 * kind ("#frame=checkbox-invisible", iCIMS's and Lever's) is a check that runs when the form's button is pressed, and is
 * not this one: a challenge it raises then is caught as a CAPTCHA after the press.
 */
export function hcaptchaBox(doc: Document): boolean {
  return Array.from(doc.querySelectorAll<HTMLIFrameElement>("iframe[src*='hcaptcha']")).some((f) => {
    if (!/#frame=checkbox(&|$)/.test(f.src) || isHidden(f)) return false;
    // (jsdom lays nothing out: hCaptcha writes the box's size on the frame itself, 303 × 78.)
    const r = f.getBoundingClientRect();
    const w = r.width || parseFloat(f.style.width) || 0;
    const h = r.height || parseFloat(f.style.height) || 0;
    if (w < 150 || h < 50) return false;
    const answer = f.parentElement?.querySelector<HTMLTextAreaElement>("textarea[name='h-captcha-response']")?.value || f.getAttribute("data-hcaptcha-response");
    return !answer;
  });
}

/** Where Submit was pressed, kept in the tab for the page that loads after it. */
export interface Press { run: string; at: number; path: string; label: string }
