import type { AtsId } from "./ats";
import { deepQueryAll, inOwnUi, isHidden } from "./dom";

/**
 * What stands between the candidate and the application form. Kestrel never signs in, creates an
 * account, accepts terms or answers a bot check: it says which of those the site wants, and waits.
 */
export type GateKind = "sign_in" | "email" | "consent" | "bot_check" | "password";
export interface Gate { kind: GateKind; message: string }

const MESSAGES: Record<GateKind, string> = {
  sign_in: "Sign in to this employer's site (or create your account there), then press Try again. Kestrel does this for you if you allow it under Profile → Employer-site accounts.",
  email: "This site confirms who you are before it shows the form. Do that step yourself, then press Try again, or let Kestrel do it under Profile → Employer-site accounts.",
  consent: "This site asks you to accept its privacy notice first. Read and accept it yourself, then press Try again.",
  bot_check: "This site is checking that you are a person. Complete the check yourself, then press Try again.",
  password: "This form also creates your account on the employer's site: choose the password yourself, then submit. Kestrel fills it only if you allow that under Profile → Employer-site accounts.",
};

/** Hooks seen on each system's own gate page (see docs/ATS-SUPPORT.md for where each was captured). */
const KNOWN: Array<{ ats?: AtsId; kind: GateKind; sel: string }> = [
  // Interstitials that replace the page: DataDome (SmartRecruiters), PerimeterX, Cloudflare's challenge page.
  { kind: "bot_check", sel: "iframe[src*='captcha-delivery.com'], #px-captcha, #challenge-form, #cf-challenge-running" },
  { ats: "workday", kind: "sign_in", sel: "[data-automation-id='signInContent'], form[data-automation-id='signInFormo'], [data-automation-id='SignInWithEmailButton'], [data-automation-id='createAccountSubmitButton']" },
  { ats: "icims", kind: "email", sel: "form#enterEmailForm, form.iCIMS_SignIn, input[name='css_loginName']" },
  { ats: "oracle", kind: "email", sel: "quick-email-verification-form, body[data-route$='email-verification']" },
  { ats: "taleo", kind: "sign_in", sel: "form#dialogTemplate-dialogForm [id$='login-name1'], form#dialogTemplate-dialogForm [id$='login-password']" },
  { ats: "taleo", kind: "email", sel: "form#dialogTemplate-dialogForm [id$='dialogForm-email']" },
  { ats: "successfactors", kind: "sign_in", sel: "#loginFlowRequired[value='true']" },
  { ats: "adp", kind: "email", sel: ".guest-login-container, [name='loginView'] #guestEmail, cx-login-page" },
  // ADP Workforce Now: after Apply, some employers show a privacy notice with "Consent & Continue" before the identity step.
  { ats: "adp", kind: "consent", sel: "sdf-button[aria-label*='Consent & Continue' i], sdf-button[aria-label*='Consent and Continue' i]" },
  { ats: "jobvite", kind: "consent", sel: "form[name='consentForm'], [ng-controller='JVConsentForm']" },
  { ats: "dayforce", kind: "consent", sel: "[test-id='client-privacy-policy-modal']" },
];

export function detectGate(doc: Document, ats: AtsId): Gate | null {
  const gate = (kind: GateKind): Gate => ({ kind, message: MESSAGES[kind] });
  // Oracle Recruiting's application ("…/apply/section/N") can keep the email-verification element of the step
  // before it in the page: the form is on screen, and it is no gate (Analog Devices, 30 Oct 2026).
  if (ats === "oracle" && /\/apply\/section\//.test(doc.defaultView?.location.pathname ?? "")) return null;
  for (const k of KNOWN) {
    if (k.ats && k.ats !== ats) continue;
    const hit = deepQueryAll(doc, k.sel).find((el) => !inOwnUi(el) && (el.tagName === "BODY" || el.tagName === "INPUT" && (el as HTMLInputElement).type === "hidden" || !isHidden(el)));
    if (hit) return gate(k.kind);
  }
  // Anything else: a password box on screen. A short form around it is a sign-in page; a long one is an
  // application that creates the account as it goes (SuccessFactors "quick apply").
  const controls = deepQueryAll<HTMLInputElement>(doc, "input:not([type='hidden']):not([type='submit']):not([type='button']), select, textarea").filter((c) => !inOwnUi(c) && !isHidden(c));
  const passwords = controls.filter((c) => c.type === "password");
  if (!passwords.length) return null;
  return gate(controls.length - passwords.length <= 4 ? "sign_in" : "password");
}
