import { dialCode, matchOption } from "@kestrel/shared";
import type { AtsId } from "./ats";
import { click, deepQueryAll, fire, inOwnUi, isHidden, setNativeValue, setText, sleep, text, typeKeys } from "./dom";

/**
 * The account an employer's site wants before it shows its application form: "Create Account" and
 * "Sign In" on Workday, the email check on iCIMS and Oracle, a guest's name and email on ADP.
 *
 * Nothing here runs unless the candidate has said, in their profile, that Kestrel may create that
 * account and sign in to it for them. The password is theirs: it is kept by the extension in their own
 * browser, handed to this module for the one field it belongs in, and never written to a report, a
 * log or the Kestrel server.
 *
 * What this module never does: answer a CAPTCHA, use a "Sign in with Google / LinkedIn" button, or try
 * a password twice. Each of those ends the attempt with the page left as it is and a sentence saying
 * what the candidate has to do. The one second try is the candidate's older password, if they saved one,
 * for accounts they made under it long ago (17 Workday sites turned the job-site password down, 8 Nov
 * 2026): one sign-in with it per site, on a sign-in form only, once the job-site password has been
 * refused there on an account that existed already; or first, on a site where it is the one that got
 * through before. It is never typed into a form that makes an account. The link or code a site emails
 * to confirm the address is read from the candidate's own Gmail, and only when they have connected it
 * (engine/mail.ts, background.ts): this module recognises the page that waits for it and types a code
 * it is handed (`enterCode`).
 */

/**
 * Where the candidate's account may be used at all: the pages a candidate applies through, and nowhere
 * else. Several of these systems serve their customers' own staff from the same host (ADP Workforce
 * Now's employee sign-in, SuccessFactors' performance pages): a password box there is not the
 * candidate's to fill, and their job-site password must never be typed into it.
 */
const CANDIDATE_PAGES: Partial<Record<AtsId, (loc: { hostname: string; pathname: string; search: string }, referrer: string) => boolean>> = {
  workday: (l) => /(^|\.)(myworkdayjobs|myworkdaysite)\.com$/.test(l.hostname),
  icims: (l) => /\.icims\.com$/.test(l.hostname) && /^\/jobs\//.test(l.pathname),
  oracle: (l) => /\/hcmUI\/CandidateExperience\//.test(l.pathname),
  taleo: (l) => /\/careersection\//.test(l.pathname),
  successfactors: (l) => /^career\d*\./.test(l.hostname) && /^\/(career|careers|sfcareer)\b/.test(l.pathname),
  // UKG's sign-in lives on a host of its own: it counts when the candidate was sent there from a posting.
  ukg: (l, ref) => /^recruiting\d*\.ultipro\.com$/.test(l.hostname) || (/^signin[\w-]*\.ultipro\.com$/.test(l.hostname) && /recruiting\d*\.ultipro\.com|[?&](redirect|return|state)/i.test(`${ref} ${l.search}`)),
  adp: (l) => (l.hostname === "workforcenow.adp.com" && /\/mdf\/recruitment\//.test(l.pathname)) || l.hostname === "myjobs.adp.com",
};

/**
 * The systems that keep the candidate signed in to an account of theirs. Their sign-in does not hold inside the
 * frame on Kestrel's Autopilot page (their session cookies are not kept for a site shown inside another: Cohesity's
 * Workday sign-in came straight back to the sign-in page, 8 Nov 2026), so Autopilot gives them a tab of their own.
 */
export const ACCOUNT_SYSTEMS = Object.keys(CANDIDATE_PAGES) as AtsId[];
/**
 * Systems with no account that still need a tab of their own. SmartRecruiters' one-click form filled in the frame on
 * Kestrel's Autopilot page, but its Next did nothing there, three times on each of three postings; the same press in a
 * tab of its own moved on to the questions (Sportradar, Mirantis, Versant, 8 Nov 2026). The form keeps its draft in the
 * site's session, which is not kept for a site shown inside another.
 */
export const OWN_TAB_SYSTEMS: AtsId[] = ["smartrecruiters"];
/** Autopilot fills this system's form in a tab of its own, never in a frame on its page. */
export const needsOwnTab = (ats: AtsId): boolean => ACCOUNT_SYSTEMS.includes(ats) || OWN_TAB_SYSTEMS.includes(ats);
/**
 * Their hosts, as host-name endings the server can match a queued posting's address against: Autopilot runs one
 * of these at a time (each may need its tab brought forward), beside the applications in frames.
 */
export const ACCOUNT_HOSTS = ["myworkdayjobs.com", "myworkdaysite.com", "workday.com", "oraclecloud.com", "icims.com", "taleo.net", "successfactors.com", "successfactors.eu", "sapsf.com", "sapsf.eu", "ultipro.com", "ukg.com", "ukg.net", "saashr.com", "workforcenow.adp.com", "myjobs.adp.com"];

/** May the candidate's employer-site account be used on this page? `practice` is the Kestrel app's own practice employer. */
export function isCandidatePage(ats: AtsId, loc: { hostname: string; pathname: string; search: string }, referrer = "", practice = false): boolean {
  if (practice) return /^\/practice\//.test(loc.pathname);
  return !!CANDIDATE_PAGES[ats]?.(loc, referrer);
}

export interface Credentials {
  email: string;
  /** For the few sites that ask for a user name rather than an email (Taleo). */
  username: string;
  password: string;
  /** The candidate's older password, for accounts made under it before Kestrel (see the header). Sign-in forms only. */
  fallback?: string;
  firstName: string;
  lastName: string;
  phone: string;
  /** The country the phone number belongs to (the profile's country), for a page that asks for its code apart from the number. */
  country?: string;
}

export type AccountMode =
  /** Buttons only: "Sign in with email", "Create account". */
  | "chooser"
  | "sign_in"
  | "create"
  /** An email (and perhaps a name) and Next: no password is asked for. */
  | "email"
  /** A box (or one box per digit) for the code the site has just emailed. */
  | "code";

export interface AccountPage {
  mode: AccountMode;
  email?: HTMLInputElement;
  username?: HTMLInputElement;
  password?: HTMLInputElement;
  confirm?: HTMLInputElement;
  firstName?: HTMLInputElement;
  lastName?: HTMLInputElement;
  phone?: HTMLInputElement;
  /** Where the page keeps the phone's country code, when it asks for it apart from the number. */
  phoneCode?: HTMLInputElement | HTMLSelectElement;
  /** Boxes the page will not go on without, not yet ticked. */
  consents: HTMLInputElement[];
  submit?: HTMLElement;
  toCreate?: HTMLElement;
  toSignIn?: HTMLElement;
  /** On a chooser: the way to an email-and-password form. */
  viaEmail?: HTMLElement;
  /** A notice in the way with one button to accept it ("Consent & Continue"): pressed only for a candidate who lets Kestrel tick acknowledgements. */
  agree?: HTMLElement;
  /** What the page says is wrong, if it says anything. */
  error: string;
  /** The page says a message has been sent that the candidate has to act on. */
  awaitingEmail: boolean;
  /** A bot check guards this page (hCaptcha, reCAPTCHA, Turnstile): "Protected by hCaptcha" under the email box, on iCIMS. */
  botCheck: boolean;
  /** On a page that says the account is not confirmed yet: the page's own way to send the confirmation email again. */
  resend?: HTMLElement;
  /** On a code page: the box for the code, or one box per character in order. */
  code?: HTMLInputElement[];
  /** The site turned down an emailed link as used or out of date (`SPENT_LINK`): no word on the password. */
  spentLink?: boolean;
}

type Hooks = Partial<Record<"email" | "username" | "password" | "confirm" | "consent" | "submitCreate" | "submitSignIn" | "submitEmail" | "toCreate" | "toSignIn" | "viaEmail" | "agree" | "phoneCode", string>>;

/** Hooks seen on each system's own account pages (fixtures: test/fixtures/gates). Anything not listed is found by what it says. */
const HOOKS: Partial<Record<AtsId, Hooks>> = {
  workday: {
    email: "input[data-automation-id='email']", password: "input[data-automation-id='password']", confirm: "input[data-automation-id='verifyPassword']",
    consent: "input[data-automation-id='createAccountCheckbox']",
    // The button itself sits under a transparent layer that takes the click.
    submitCreate: "[data-automation-id='click_filter'][aria-label='Create Account'], [data-automation-id='createAccountSubmitButton']",
    submitSignIn: "[data-automation-id='click_filter'][aria-label='Sign In'], [data-automation-id='click_filter'][aria-label='Submit'], [data-automation-id='signInSubmitButton']",
    toCreate: "[data-automation-id='createAccountLink']", toSignIn: "[data-automation-id='signInLink']", viaEmail: "[data-automation-id='SignInWithEmailButton']",
  },
  // Some employers' email step also asks for a phone, its country code a list of its own that keeps the choice in a hidden
  // box (Navitus, 8 Nov 2026: "Invalid phone number. Verify the phone country code and number." with the code left empty).
  icims: { email: "input[name='css_loginName'], form#enterEmailForm input[type='email']", consent: "form#enterEmailForm input[type='checkbox']", submitEmail: "#enterEmailSubmitButton", phoneCode: "form#enterEmailForm #selectedCountryCode, form#enterEmailForm input[name='countryCodeSelect']" },
  oracle: { email: "input[name='primary-email']", consent: "#legal-disclaimer-checkbox", submitEmail: "button.apply-flow-pagination__button[type='submit']" },
  taleo: {
    username: "[id$='login-name1']", password: "[id$='login-password']", email: "[id$='dialogForm-email']",
    submitSignIn: "[id$='login-defaultCmd']", submitEmail: "[id$='niceCommandButton_continue']", toCreate: "[id$='login-register']",
  },
  successfactors: { email: "#username", password: "#password", toCreate: "a[href*='createAccount' i], a[id*='createAccount' i]" },
  ukg: { email: "input#username", password: "input#password", submitSignIn: "button[type='submit'][name='action']" },
  adp: { email: "#guestEmail", submitEmail: "#recruitment_login_recaptcha", agree: "sdf-button[aria-label*='Consent & Continue' i], sdf-button[aria-label*='Consent and Continue' i]" },
};

/** Fields that exist to catch software: a person never sees them, and nothing may be typed in them. */
const TRAP = "[data-automation-id='beecatcher'], [name*='honey' i], [id*='honey' i], [name='website'][tabindex='-1'], [autocomplete='off'][tabindex='-1'][aria-hidden='true']";
const OTHER_SERVICE = /google|linkedin|facebook|apple|microsoft|seek|indeed|xing|sso\b|single sign/i;

const shown = (el: HTMLElement) => !inOwnUi(el) && !isHidden(el) && !el.matches(TRAP) && !el.closest("[aria-hidden='true']");
const said = (el: HTMLElement) => ((el as HTMLInputElement).value && /^(button|submit)$/.test((el as HTMLInputElement).type) ? (el as HTMLInputElement).value : text(el) || el.getAttribute("aria-label") || el.getAttribute("title") || "").replace(/\s+/g, " ").trim();
const labelOf = (el: HTMLInputElement): string => {
  const doc = el.ownerDocument;
  const byFor = el.id ? Array.from(doc.querySelectorAll<HTMLLabelElement>("label")).find((l) => l.htmlFor === el.id) : null;
  return `${text(byFor) || text(el.closest("label"))} ${el.getAttribute("aria-label") || ""} ${el.placeholder || ""} ${el.name} ${el.id} ${el.getAttribute("autocomplete") || ""} ${el.getAttribute("data-automation-id") || ""}`.toLowerCase();
};

function first<T extends HTMLElement>(doc: Document, sel: string | undefined): T | undefined {
  return sel ? deepQueryAll<T>(doc, sel).find(shown) : undefined;
}

function button(doc: Document, re: RegExp, within?: Element | null): HTMLElement | undefined {
  const scope = (within ?? doc) as ParentNode;
  return deepQueryAll<HTMLElement>(scope, "button, input[type='submit'], input[type='button'], [role='button'], a").filter(shown).find((b) => {
    const l = said(b);
    return re.test(l) && !OTHER_SERVICE.test(`${l} ${b.id} ${b.className} ${b.getAttribute("data-automation-id") || ""}`);
  });
}

const ERRORS = "[data-automation-id='errorMessage'], [data-automation-id='errorBanner'], [data-automation-id='inputAlert'], [role='alert'], .error-message, .errors, .alert-danger, .iCIMS_Message_Error, [class*='error-text' i], [id*='error' i][class*='message' i]";
/** A box for an emailed code, by what it says about itself. */
const CODE_BOX = /\b(code|pin|passcode|otp|one[- ]time|verification|security code|confirmation)\b/;

/**
 * The boxes a code goes in: one box labelled as such, or a row of single-character boxes (one per
 * digit). Empty when the page has none.
 */
export function codeBoxes(inputs: HTMLInputElement[]): HTMLInputElement[] {
  const single = inputs.filter((i) => i.maxLength === 1 && /^(text|tel|number|password|)$/.test(i.type));
  if (single.length >= 4 && single.length <= 8) {
    // The row: boxes that share their nearest common container.
    const parent = single[0].parentElement?.closest("div, fieldset, form, section, li, span") ?? single[0].parentElement;
    const row = single.filter((b) => parent?.contains(b));
    if (row.length >= 4) return row;
  }
  const one = inputs.find((i) => i.type !== "password" && i.type !== "email" && (i.autocomplete === "one-time-code" || CODE_BOX.test(labelOf(i)) && !/e-?mail|phone|zip|postal/.test(labelOf(i))));
  if (!one) return [];
  // A row of look-alike boxes that limit themselves to one character in script, not by maxlength (Oracle Recruiting's
  // PIN, 30 Oct 2026): the box found is the first of them, and the code goes one character per box.
  const row = sameRow(one, inputs);
  return row.length >= 4 && row.length <= 8 ? row : [one];
}

/** The inputs that sit beside this one as equals: same type and class, in the nearest container holding several of them. */
function sameRow(box: HTMLInputElement, inputs: HTMLInputElement[]): HTMLInputElement[] {
  const like = (i: HTMLInputElement) => i.type === box.type && i.className === box.className && i.type !== "password" && i.type !== "email";
  for (let p = box.parentElement, d = 0; p && d < 4; p = p.parentElement, d++) {
    const row = inputs.filter((i) => p.contains(i) && like(i));
    if (row.length >= 4) return row.length <= 8 ? row : [];
  }
  return [];
}

/**
 * The sign-in page itself says the account exists but is not confirmed yet ("Verify your account before you sign in
 * or request a verification email": Workday, after Create Account, on NCR's tenant). The password is not wrong, and
 * the way on is the emailed link, not a second try or a new account.
 */
export const VERIFY_FIRST = /verify your (e-?mail|account)|(account|e-?mail)( address)? (has )?not (yet )?(been )?(verified|activated|confirmed)|request a (new )?verification (e-?mail|link)|activate your (candidate )?account|confirm your e-?mail/i;

/** The control that sends a site's confirmation email again ("…or request a verification email"). Never a code's "Resend code". */
const RESEND = /^(request a (new )?verification (e-?mail|link)|resend( (the|a|account))? (verification|confirmation|activation)( e-?mail| link)?|(re)?send (a |the )?(new )?(verification|confirmation|activation) (e-?mail|link)|resend e-?mail)$/i;

/**
 * Workday's answer to an emailed link opened a second time, or after its 24 hours: "Invalid Token" over the sign-in
 * form, at …/login/error. Its own email says so ("If you click on the link a second time, you will receive an error
 * stating the token is invalid"). It is about the link, never the password (Medtronic, DraftKings, 8 Nov 2026).
 */
export const SPENT_LINK = /\binvalid token\b|\b(token|link) (is invalid|is not valid|has expired|is expired|has already been used)\b/i;
/** One notice on the page that is only that answer (a short one: a longer text may say more than it). */
const spent = (t: string) => t.length < 80 && SPENT_LINK.test(t);
/** Said when that is where the account step ends. */
export const SPENT = "The site turned down the confirmation link from your email as used or out of date (Workday's links work once, for 24 hours). Your account may well be confirmed already: sign in on this site yourself (or use “Forgot your password?”), then press Try again.";

/**
 * Where the account step stops on a page it will not or cannot work, for a candidate who lets Kestrel sign in. Each
 * said in its own words: all three used to give the gate's general sentence ("Sign in to this employer's site…", "This
 * site confirms who you are…", which also tells them to allow what they already have), so a stopped run did not say
 * which it was (Ford, Mercury Insurance, 8 Nov 2026).
 */
export const NOT_HERE = (host: string) => `This sign-in page (${host}) is not one of the pages candidates apply through, so Kestrel does not use your employer-site account on it. If it is the right page, sign in yourself, then press Try again.`;
export const UNREADABLE = "Kestrel could not make out this site's account page: it shows no email, password or code box Kestrel knows. Do this step yourself, then press Try again.";
export const GAVE_UP = "Kestrel went round this site's account pages ten times without reaching the form. Finish this step yourself, then press Try again.";

/**
 * Where to go once the site has turned an emailed link down as spent: back to the page that asked for the email
 * (`from`, kept when the link was opened), once, where the sign-in gets a clean first try. Null: stop and say `SPENT`.
 * Never anywhere but this same site.
 */
export function backFromSpentLink(from: string | null, here: string, wentBack: boolean): string | null {
  if (!from || wentBack) return null;
  try { return new URL(from).origin === new URL(here).origin && from !== here ? from : null; } catch { return null; }
}

/**
 * When to press the page's own "send the confirmation email again" (Workday's "Resend Account Verification", CME Group,
 * 8 Nov 2026): at once for an account made before this tab (its email is used, out of date, or was never sent); for one
 * this tab has just asked for, once its email has had a minute to come.
 */
export function resendDue(o: { earlier: boolean; waited: number; resent: boolean; offered: boolean }): boolean {
  return o.offered && !o.resent && (o.earlier || o.waited >= 60_000);
}

const AWAIT_EMAIL = /verify your (e-?mail|account)|verification (e-?mail|link)|check your (e-?mail|inbox)|we('ve| have) sent (you )?an? (e-?mail|link|code)|confirm your e-?mail|activation (e-?mail|link)|(security|verification|one[- ]time) (code|pin)|enter the code/i;

/** Reads the account page on screen. Null when there is none it can make sense of (a bot check, a federated sign-in). */
export function readAccountPage(doc: Document, ats: AtsId): AccountPage | null {
  // Oracle Recruiting goes straight from the email step to the application ("…/apply/section/1") for a new
  // candidate. That form asks for the email again under the same name, which is not the email step coming back
  // (Oracle, 30 Oct 2026: "the site did not move on" while it had).
  if (ats === "oracle" && /\/apply\/section\//.test(doc.defaultView?.location.pathname ?? "")) return null;
  const hooks = HOOKS[ats] ?? {};
  const inputs = deepQueryAll<HTMLInputElement>(doc, "input:not([type='hidden']):not([type='submit']):not([type='button']):not([type='image'])").filter(shown);
  const passwords = inputs.filter((i) => i.type === "password");
  const texts = inputs.filter((i) => /^(text|email|tel|)$/.test(i.type));
  const password = first<HTMLInputElement>(doc, hooks.password) ?? passwords[0];
  const confirm = first<HTMLInputElement>(doc, hooks.confirm) ?? passwords.find((p) => p !== password && /confirm|verify|re-?(enter|type)|repeat|again|retype/.test(labelOf(p))) ?? (passwords.length === 2 ? passwords.find((p) => p !== password) : undefined);
  const username = first<HTMLInputElement>(doc, hooks.username) ?? texts.find((i) => /user ?name|login ?(name|id)|user ?id/.test(labelOf(i)) && !/e-?mail/.test(labelOf(i)));
  const email = first<HTMLInputElement>(doc, hooks.email) ?? texts.find((i) => i !== username && (i.type === "email" || /e-?mail/.test(labelOf(i))));
  const scope = (password ?? email ?? username)?.closest("form, [role='dialog'], [data-automation-id='signInContent'], main, section") ?? doc.body;
  const pageText = text(doc.body).slice(0, 6000);
  // Notices in the same boxes are not errors: Oracle's "The verification code was sent to this email address…" was
  // reported as the code being refused (CX 3, CX 1001, 30 Oct 2026); Workday's "Account Activated", above its sign-in after
  // the emailed link, was read as the password being turned down (GHR, Frostbank, Ensemble, 8 Nov 2026).
  const notes = deepQueryAll<HTMLElement>(doc, ERRORS).filter(shown).map((e) => text(e)).filter((t) => t && t.length < 300 && !/success|uploaded|\baccount (has been |is |was )?(activated|verified|confirmed)\b/i.test(t) && !/^(the |a |your )?(verification |security |one-time )?(code|link|e-?mail) (was|has been|is being) sent\b|^we('ve| have)? (just )?(sent|emailed)\b/i.test(t.trim()));
  // Workday's "Invalid Token" stays on its sign-in page after an emailed link was turned down: it is no answer to a
  // sign-in pressed under it, and was reported as the password being refused (Medtronic, DraftKings, 8 Nov 2026).
  // (Workday's only: elsewhere a "token" can be the emailed code itself, and its refusal is an answer.)
  const spentLink = ats === "workday" && notes.some((t) => spent(t.trim()));
  const error = notes.filter((t) => !(spentLink && spent(t.trim()))).join(" ").slice(0, 240);
  const botCheck = !!doc.querySelector("iframe[src*='hcaptcha.com'], iframe[src*='recaptcha'], iframe[src*='challenges.cloudflare.com'], .h-captcha, [data-hcaptcha-widget-id], .g-recaptcha, .cf-turnstile")
    || /protected by (h|re)captcha/i.test(pageText);
  const unconfirmed = VERIFY_FIRST.test(error);
  const base = { consents: [] as HTMLInputElement[], error, awaitingEmail: (AWAIT_EMAIL.test(pageText) && !password) || unconfirmed, botCheck, resend: unconfirmed || VERIFY_FIRST.test(pageText) ? button(doc, RESEND) : undefined, ...(spentLink ? { spentLink } : {}) };

  // The emailed code: a page with its box (or boxes) and no password. Whatever email box it still shows is the one already given.
  const code = password ? [] : codeBoxes(inputs.filter((i) => !i.readOnly && !i.disabled));
  if (code.length && (AWAIT_EMAIL.test(pageText) || code.length > 1 || code[0].autocomplete === "one-time-code")) {
    const scope2 = code[0].closest("form, [role='dialog'], main, section") ?? doc.body;
    const submit = (scope2.querySelector<HTMLElement>("button[type='submit'], input[type='submit']") && shown(scope2.querySelector<HTMLElement>("button[type='submit'], input[type='submit']")!) ? scope2.querySelector<HTMLElement>("button[type='submit'], input[type='submit']")! : undefined)
      ?? button(doc, /^(verify|verify (code|email|identity)|confirm|submit|continue|next|done|sign in)$/i, scope2) ?? button(doc, /^(verify|confirm|submit|continue|next)$/i);
    return { ...base, awaitingEmail: true, mode: "code", code, submit, consents: [] };
  }

  const toCreate = first<HTMLElement>(doc, hooks.toCreate) ?? button(doc, /^(create (an? |a new |new )?account|sign up|register( now)?|new (user|candidate)|i('m| am) (a )?new( user| here)?|don'?t have an account\??( sign up| create one)?)$/i);
  const toSignIn = first<HTMLElement>(doc, hooks.toSignIn) ?? button(doc, /^(sign in|log ?in|already have an account\??( sign in| log in)?|returning (user|candidate)|have an account\? sign in)$/i);

  if (!password && !email && !username) {
    const viaEmail = first<HTMLElement>(doc, hooks.viaEmail) ?? button(doc, /^(sign in|log ?in|continue|sign up) with e-?mail$|^use (my |your )?e-?mail/i);
    const agree = first<HTMLElement>(doc, hooks.agree);
    // "We have sent you a verification email": a page with nothing to fill, and the candidate's to act on.
    if (viaEmail || toCreate || toSignIn || agree || base.awaitingEmail) return { ...base, mode: "chooser", viaEmail, toCreate, toSignIn, agree };
    return null;
  }

  const consents = (hooks.consent ? deepQueryAll<HTMLInputElement>(doc, hooks.consent) : Array.from(scope.querySelectorAll<HTMLInputElement>("input[type='checkbox']")))
    .filter((c) => !inOwnUi(c) && !c.matches(TRAP) && !c.checked && !/remember|keep me|stay signed|newsletter|marketing|job alert|notif/i.test(labelOf(c)));
  const mode: AccountMode = password ? (confirm ? "create" : "sign_in") : "email";
  const firstName = texts.find((i) => /first ?name|given ?name/.test(labelOf(i)));
  const lastName = texts.find((i) => /last ?name|family ?name|surname/.test(labelOf(i)));
  // (Not the search box of a country-code list, labelled "Phone Country Code".)
  const phone = inputs.find((i) => (i.type === "tel" || /phone|mobile/.test(labelOf(i))) && !/country ?code|dial(l?ing)? code|calling code/.test(labelOf(i)));
  const phoneCode = (hooks.phoneCode ? doc.querySelector<HTMLInputElement>(hooks.phoneCode) : null)
    ?? Array.from(scope.querySelectorAll<HTMLSelectElement>("select")).find((s) => !inOwnUi(s) && /country ?code|dial(l?ing)? code|calling code/.test(labelOf(s as unknown as HTMLInputElement))) ?? undefined;
  const submit = first<HTMLElement>(doc, mode === "create" ? hooks.submitCreate : mode === "sign_in" ? hooks.submitSignIn : hooks.submitEmail)
    ?? (scope.querySelector<HTMLElement>("button[type='submit'], input[type='submit']") && shown(scope.querySelector<HTMLElement>("button[type='submit'], input[type='submit']")!) ? scope.querySelector<HTMLElement>("button[type='submit'], input[type='submit']")! : undefined)
    ?? button(doc, mode === "create" ? /^(create (my |an? )?account|sign up|register|submit|continue|next)$/i : mode === "sign_in" ? /^(sign in|log ?in|login|submit|continue|next)$/i : /^(next|continue|submit|start|get started|verify)$/i, scope);
  return { ...base, mode, email, username, password, confirm, firstName, lastName, phone, phoneCode: phone ? phoneCode : undefined, consents, submit, toCreate: mode === "create" ? undefined : toCreate, toSignIn: mode === "sign_in" ? undefined : toSignIn };
}

/** The candidate's to do, when Kestrel may not read their mail (or found nothing in it). */
export const BOT_CHECK = "This site runs a bot check (a CAPTCHA) after your email, and Kestrel never answers those. Finish it in this tab, then press Try again.";
export const AWAITING = "This site has emailed you a link or a code to confirm it is you. Do that, then press Try again. (Connect Gmail from the Kestrel toolbar button and Kestrel does this step for you.)";

export type StepResult =
  /** Something was pressed: look at the page again once it has settled. */
  | { ok: true; did: "chose_email" | "to_create" | "to_sign_in" | "signed_in" | "signed_in_fallback" | "created" | "created_again" | "gave_email" | "agreed" | "entered_code" }
  | { ok: false; reason: string };

/** Both of the candidate's saved passwords have been turned down on this site's sign-in. */
export const NEITHER = "Neither of your saved passwords was accepted here. Sign in yourself or use “Forgot your password?”, then press Try again.";
/** A sign-in turned down after Create Account, and no confirmation email for it in the candidate's Gmail (content/index.ts). */
export const EXISTED = "The site turned down the sign-in, and no confirmation email for it is in your Gmail, so the account most likely existed already. Sign in here yourself (or use “Forgot your password?”), then press Try again.";

/**
 * The account was there before this run (EXISTED), made under a password other than the job-site one. Null: the older
 * password gets its one sign-in, and `tried` now says so. Otherwise the sentence to stop with.
 */
export function onExisted(tried: StepOptions["tried"], fallbackSaved: boolean): string | null {
  if (tried.fallback) return NEITHER;
  if (!fallbackSaved) return EXISTED;
  tried.existed = true;
  return null;
}

export interface StepOptions {
  /** The candidate lets Kestrel tick "I agree" boxes (Profile → Standing answers). Without it an account's terms box stops the step. */
  mayAgree: boolean;
  /**
   * What this tab has already tried on this site: nothing is tried twice. `fallback`: the older password has had its one
   * sign-in. `existed`: the caller has worked out that the account was there before this run (a refused sign-in after
   * Create Account, and no confirmation email for it).
   */
  tried: { signIn?: boolean; create?: boolean; email?: boolean; recreate?: boolean; createRefused?: boolean; fallback?: boolean; existed?: boolean };
  /** An account is known to exist on this site (Kestrel created it, or signed in to it, before). */
  known: boolean;
  /** The older password is the one that got through on this site before: its sign-in comes first, in place of the job-site password's. */
  fallbackFirst?: boolean;
}

function type(el: HTMLInputElement, value: string): boolean {
  setText(el, value);
  return el.value === value;
}

/**
 * Sets a phone's country code to the candidate's country. Returns its dialling code ("1"), or "" when it could not.
 * iCIMS's list is a row per country (<li value="US">(+1) United States</li>) that keeps the choice in a hidden box: the
 * row is clicked, as a person would, and the box given the row's own value if the page's script did not do it.
 */
function choosePhoneCode(box: HTMLInputElement | HTMLSelectElement, country: string): string {
  const d = dialCode(country);
  if (!d) return "";
  if (box.tagName === "SELECT") {
    const sel = box as HTMLSelectElement;
    const i = matchOption("phone_country", country, Array.from(sel.options).map((o) => text(o)));
    if (i < 0) return "";
    sel.selectedIndex = i;
    fire(sel, "change");
    return sel.selectedIndex === i ? d.dial : "";
  }
  const scope = box.closest(".country-code, .country-phone-group, form") ?? box.ownerDocument;
  const rows = Array.from(scope.querySelectorAll<HTMLElement>("li[value], [role='option'][value]")).filter((r) => !!r.getAttribute("value") && r.getAttribute("value") !== "-1");
  const i = matchOption("phone_country", country, rows.map((r) => text(r)));
  if (i < 0) return "";
  const want = rows[i].getAttribute("value")!;
  if (box.value !== want) click(rows[i]);
  if (box.value !== want) setNativeValue(box, want);
  return box.value === want ? d.dial : "";
}

/**
 * Which of the password rules a page lists the password breaks, in the page's own terms. Only rules the page
 * states are checked; a page that lists none passes anything. The password itself is never part of the answer.
 */
export function passwordRulesBroken(pageText: string, password: string): string[] {
  const at = pageText.search(/password (requirements|rules|must)/i);
  if (at < 0) return [];
  const rules = pageText.slice(at, at + 600).toLowerCase();
  const out: string[] = [];
  if (/upper ?case/.test(rules) && !/[A-Z]/.test(password)) out.push("an uppercase letter");
  if (/lower ?case/.test(rules) && !/[a-z]/.test(password)) out.push("a lowercase letter");
  if (/special|symbol|non-?alphanumeric/.test(rules) && !/[^A-Za-z0-9]/.test(password)) out.push("a special character");
  if (/numeric|number|digit/.test(rules) && !/[0-9]/.test(password)) out.push("a number");
  const min = /(minimum of|at least|min(imum)?\.?)\s*(\d{1,2})\s*characters?/.exec(rules);
  if (min && password.length < Number(min[3])) out.push(`at least ${min[3]} characters`);
  return out;
}

/** Presses the page's own button once the page allows it: many keep it switched off until the form is complete. */
async function press(b: HTMLElement): Promise<boolean> {
  const off = () => (b as HTMLButtonElement).disabled || b.getAttribute("aria-disabled") === "true";
  for (let i = 0; i < 20 && off(); i++) await sleep(150);
  if (off()) return false;
  click(b);
  return true;
}
const SWITCHED_OFF = "The page keeps its button switched off, so something on it is still missing. Finish this step yourself, then press Try again.";
/** Said when the page drew its form again between reading it and using it: the caller reads it afresh. */
export const REDRAWN = "The account form was redrawn while Kestrel was using it.";

/**
 * One move on the account page: choose the email route, switch between "sign in" and "create",
 * or fill the form in front of it and press its button. The caller waits, looks again and calls
 * once more, until the page is gone or a step says why it stopped.
 */
export async function accountStep(page: AccountPage, creds: Credentials, o: StepOptions): Promise<StepResult> {
  const stop = (reason: string): StepResult => ({ ok: false, reason });
  if (page.awaitingEmail || page.mode === "code") return stop(AWAITING);

  if (page.mode === "chooser" && page.agree) {
    if (!o.mayAgree) return stop("This site asks you to accept its privacy notice first. Read and accept it yourself, or let Kestrel tick acknowledgements under Profile → Standing answers.");
    click(page.agree);
    return { ok: true, did: "agreed" };
  }
  if (page.mode === "chooser") {
    // An account that exists is signed in to; otherwise the page's own first offer is taken.
    const el = (o.known ? page.viaEmail ?? page.toSignIn : page.viaEmail ?? page.toCreate ?? page.toSignIn);
    if (!el) return stop("This sign-in page offers no way in with an email and password.");
    click(el);
    return { ok: true, did: "chose_email" };
  }

  if (page.mode === "email") {
    if (o.tried.email) {
      if (page.error) return stop(`The site did not accept your email: ${page.error}`);
      // The email was given and the page is still waiting on its bot check: that is the candidate's to pass, never Kestrel's.
      if (page.botCheck) return stop(BOT_CHECK);
      return stop("The site did not move on after your email was entered. Finish this step yourself, then press Try again.");
    }
    if (page.consents.length && !o.mayAgree) return stop("This site asks you to accept its terms before it goes on. Tick the box yourself, or let Kestrel tick acknowledgements under Profile → Standing answers.");
    if (!page.submit) return stop("Kestrel could not find the button that moves this page on.");
    if (page.email && !type(page.email, creds.email)) return stop("The email box did not keep what was typed.");
    if (page.firstName && !page.firstName.value) type(page.firstName, creds.firstName);
    if (page.lastName && !page.lastName.value) type(page.lastName, creds.lastName);
    if (page.phone && page.phone.value.replace(/\D/g, "").length < 7 && creds.phone) {
      // A number whose country code is asked for apart from it: the code first, then the number without it. Where the
      // code cannot be set, the number is left out rather than sent without one.
      const dial = page.phoneCode ? choosePhoneCode(page.phoneCode, creds.country ?? "") : "";
      if (!page.phoneCode) type(page.phone, creds.phone);
      else if (dial) type(page.phone, creds.phone.replace(new RegExp(`^\\s*(\\+|00)\\s*${dial}[\\s.-]*`), ""));
    }
    for (const c of page.consents) click(c);
    await sleep(150);
    if (!(await press(page.submit))) return stop(SWITCHED_OFF);
    o.tried.email = true;
    return { ok: true, did: "gave_email" };
  }

  if (!creds.password) return stop("No job-site password is saved in this browser. Add one from the Kestrel toolbar button, then press Try again.");

  if (page.mode === "sign_in") {
    // The older password's one sign-in. First, on a site where it is the one that got through before; otherwise only once
    // the job-site password has been turned down on an account that was there already: the caller found no email after
    // Create Account, or the site answered Create Account with "already exists". Never the same password twice.
    const existed = !!o.tried.existed || (!!o.tried.create && !!o.tried.createRefused);
    const older = !!creds.fallback && creds.fallback !== creds.password && !o.tried.fallback && (o.tried.signIn ? existed : !!o.fallbackFirst && !o.tried.create);
    if (o.tried.signIn && !older) {
      // The password was turned down once. Trying it again risks locking the account: make one instead, if that has not been tried.
      // Also when the site was thought to have one: that record can be stale (an account made under an earlier password, or
      // none at all), and the refusal has just disproved it (Workday, HP and BD, 30 Oct 2026). If one does exist, the site says so.
      if (!o.tried.create && page.toCreate) { click(page.toCreate); return { ok: true, did: "to_create" }; }
      // The older password had its sign-in here, and the job-site one has been turned down since Create Account.
      if (o.tried.fallback && o.tried.create) return stop(NEITHER);
      return stop(page.error ? `This site did not accept your saved email and password: ${page.error}` : "This site did not accept your saved email and password. Sign in yourself (or reset the password there), then press Try again.");
    }
    const who = page.username ?? page.email;
    if (!who || !page.password || !page.submit) return stop("Kestrel could not find this sign-in form's fields.");
    if (![who, page.password, page.submit].every((el) => el.isConnected)) return stop(REDRAWN);
    if (!type(who, page.username && creds.username ? creds.username : creds.email)) return stop("The sign-in box did not keep what was typed.");
    if (!type(page.password, older ? creds.fallback! : creds.password)) return stop("The password box did not keep what was typed.");
    await sleep(150);
    if (!(await press(page.submit))) return stop(SWITCHED_OFF);
    o.tried.signIn = true;
    if (older) o.tried.fallback = true;
    return { ok: true, did: older ? "signed_in_fallback" : "signed_in" };
  }

  // Create an account.
  // The create form again, after Create Account was pressed: the site turned it down (a password rule, a
  // terms box, an address in use). That is what to report, not a sign-in to an account that may not exist
  // (Workday, WK and Clearesult, 30 Oct 2026, went to sign in after a refused create and were refused there).
  if (o.tried.create && !o.tried.signIn && page.error && !/already|exists|in use|registered/i.test(page.error)) return stop(`This site would not create the account: ${page.error}`);
  // The create form again with no answer at all (no error, nothing new): the press never reached the page. Workday
  // redraws its form when Autopilot brings the tab forward, and what was typed went into the copy it threw away
  // (WK and Clearesult, 30 Oct 2026: no account, no email, then a refused sign-in). Once more, on the form now showing.
  const again = o.tried.create && !o.tried.signIn && !page.error && !o.tried.recreate;
  // "An account with this email already exists": no new account was made, so no activation email is coming.
  if (o.tried.create && page.error) o.tried.createRefused = true;
  if (again) o.tried.recreate = true;
  else if (o.known && page.toSignIn && !o.tried.signIn) { click(page.toSignIn); return { ok: true, did: "to_sign_in" }; }
  if (o.tried.create && !again) {
    // "An account with this email already exists": then it is signed in to, once.
    if (!o.tried.signIn && page.toSignIn) { click(page.toSignIn); return { ok: true, did: "to_sign_in" }; }
    // Signed in and refused, then refused a new account: one exists under another password.
    if (o.tried.signIn) return stop(`This site did not accept your saved email and password, and would not make a new account${page.error ? `: ${page.error}` : ""}. Reset the password on the site (or sign in yourself), then press Try again.`);
    return stop(page.error ? `This site would not create the account: ${page.error}` : "This site would not create the account. Finish this step yourself, then press Try again.");
  }
  if (page.consents.length && !o.mayAgree) return stop("Creating this account means accepting the site's terms. Tick the box yourself, or let Kestrel tick acknowledgements under Profile → Standing answers.");
  if (!page.password || !page.confirm || !page.submit) return stop("Kestrel could not find this account form's fields.");
  // A form redrawn since it was read: typing into the old copy keeps nothing and pressing it does nothing.
  if (![page.password, page.confirm, page.submit, page.email].every((el) => !el || el.isConnected)) return stop(REDRAWN);
  // The site lists its password rules ("An uppercase character", "A special character", "A minimum of 8 characters"):
  // a saved password that breaks one is turned down, so say which before pressing anything (Workday, 30 Oct 2026).
  const broken = passwordRulesBroken(text(page.password.ownerDocument.body), creds.password);
  if (broken.length) return stop(`Your saved job-site password does not meet this site's rules: it needs ${broken.join(", ")}. Set a new one from the Kestrel toolbar button, then press Try again.`);
  if (page.username && creds.username && !type(page.username, creds.username)) return stop("The user name box did not keep what was typed.");
  if (page.email && !type(page.email, creds.email)) return stop("The email box did not keep what was typed.");
  if (page.firstName && !page.firstName.value) type(page.firstName, creds.firstName);
  if (page.lastName && !page.lastName.value) type(page.lastName, creds.lastName);
  if (!type(page.password, creds.password) || !type(page.confirm, creds.password)) return stop("The password boxes did not keep what was typed.");
  for (const c of page.consents) click(c);
  await sleep(150);
  if (!(await press(page.submit))) return stop(SWITCHED_OFF);
  o.tried.create = true;
  // A sign-in refused before this account existed says nothing about the account just made: the site's next sign-in
  // page gets one try with it (Workday, Western Union and Coke, 30 Oct 2026, stopped there instead).
  o.tried.signIn = false;
  return { ok: true, did: again ? "created_again" : "created" };
}

/**
 * Types the code the site emailed into its box (or one character per box) and presses the page's own
 * button, if it has one: some pages go on by themselves once the last box is filled.
 */
/**
 * Types the code key by key, the way a person does: one character, then wherever the page moved the focus
 * (code widgets jump to the next box by themselves). Kept when the box, or the row it starts, reads back the code.
 */
async function keyIn(start: HTMLInputElement, code: string, row?: HTMLInputElement[]): Promise<boolean> {
  const doc = start.ownerDocument;
  let el: HTMLInputElement = start;
  setText(start, "");
  for (const ch of code) {
    typeKeys(el, ch, { clear: false });
    await sleep(60);
    const next = doc.activeElement as HTMLInputElement | null;
    if (next && next.tagName === "INPUT" && next !== el && !next.value) el = next;
    else if (row) { const i = row.indexOf(el); if (i >= 0 && i + 1 < row.length && el.value) el = row[i + 1]; }
  }
  const alnum = (s: string) => s.replace(/[^0-9a-z]/gi, "");
  const read = row ? row.map((b) => b.value).join("") : start.value;
  return alnum(read) === alnum(code) || (!row && alnum(sameRow(start, deepQueryAll<HTMLInputElement>(doc, "input")).map((b) => b.value).join("")) === alnum(code));
}

export async function enterCode(page: AccountPage, code: string): Promise<StepResult> {
  const boxes = page.code ?? [];
  if (!boxes.length) return { ok: false, reason: "Kestrel could not find the box for the code on this page." };
  if (boxes.length === 1) {
    if (!type(boxes[0], code) && !(await keyIn(boxes[0], code))) return { ok: false, reason: "The code box did not keep what was typed." };
  } else {
    if (boxes.length !== code.length) return { ok: false, reason: `This page wants a ${boxes.length}-character code; the email gave ${code.length}. Type it yourself, then press Try again.` };
    for (let i = 0; i < boxes.length; i++) {
      setText(boxes[i], code[i]);
      await sleep(40);
    }
    if (boxes.map((b) => b.value).join("") !== code && !(await keyIn(boxes[0], code, boxes))) return { ok: false, reason: "The code boxes did not keep what was typed." };
  }
  await sleep(200);
  // Pages that submit by themselves once the code is complete may already be gone.
  if (page.submit && page.submit.isConnected && !isHidden(page.submit)) {
    if (!(await press(page.submit))) return { ok: false, reason: SWITCHED_OFF };
  }
  return { ok: true, did: "entered_code" };
}
