import { UI_ATTR, cssEscape, deepQueryAll, inOwnUi, isHidden, rootOf, setText, sleep, text, typeKeys } from "./dom";

/**
 * The page side of an emailed one-time code: is a code being asked for, which box (or row of one-character
 * boxes) it goes in, typing it there, whether the page turned it down, and the page's own button that sends it.
 *
 * Ported from the owner's earlier extension (PrabPM/jobright-autoskip, ats_content.js), where each rule was
 * added after a real site broke the version before it: the patterns, and the order things are tried in, are
 * kept as they were. What changed is Kestrel's: the document is passed in (content scripts run in every frame,
 * and the tests use jsdom), inputs are typed through dom.ts (`setText`, `typeKeys`), open shadow roots are
 * searched, and Kestrel's own panel, hidden boxes and honeypots are never touched.
 *
 * jsdom has no layout: every rect is 0×0. A size the page cannot report is unknown, never a reason to leave a
 * box out; visibility comes from `isHidden`. A page with layout (any real browser) gets the source's size rules.
 */

// ---- patterns (ats_content.js lines 69-79) -------------------------------------------------------------

export const OTP_FIELD_PATTERN = /\b(otp|one[-\s]?time\s*(code|password)?|verification\s*code|verify\s*code|security\s*code|passcode)\b/i;
export const OTP_SECTION_PATTERN = /\b(a verification code was sent|verification code was sent|code was sent to|enter the 8-character code|confirm you'?re a human|security code required|enter.*security code|enter.*verification code|your verification code)\b/i;
/** Asks for an address near "sent to", so a certification-code question on an application form does not count. */
export const OTP_EMAIL_SENT_PATTERN = /a verification code was sent to .{3,80}@.{3,80}\.|verification code was sent to your email|code was sent to your email/i;
export const INVALID_OTP_PATTERN = /\b(?:otp|code|security code|verification code).{0,100}\b(?:incorrect|invalid|wrong|expired|doesn'?t match|does not match)\b|\b(?:incorrect|invalid|wrong|expired).{0,100}\b(?:otp|code|security code|verification code)\b/i;

/** Fields that exist to catch software: a person never sees them, and nothing may be typed in them. */
const TRAP = "[data-automation-id='beecatcher'], [name*='honey' i], [id*='honey' i], [name='website'][tabindex='-1'], [tabindex='-1'][aria-hidden='true']";
const OTHER_SERVICE = /google|linkedin|facebook|apple|microsoft|seek|indeed|xing|sso\b|single sign/i;
const EDITABLE = new Set(["text", "tel", "number", "password", "search", "email", "url"]);
// Node.DOCUMENT_POSITION_*: there is no global Node where the tests run.
const PRECEDING = 2;
const FOLLOWING = 4;

// ---- small helpers -------------------------------------------------------------------------------------

const isInput = (el: Element | null | undefined): el is HTMLInputElement => el?.localName === "input";
const typeOf = (el: HTMLInputElement) => (el.type || "text").toLowerCase();
const modeOf = (el: HTMLInputElement) => (el.inputMode || el.getAttribute("inputmode") || "").toLowerCase();
const allInputs = (doc: Document) => deepQueryAll<HTMLInputElement>(doc, "input");

/** Not Kestrel's own panel, not a honeypot. */
const safe = (el: Element) => !inOwnUi(el) && !el.matches(TRAP);

/** Does this document lay itself out? jsdom does not: every rect is 0×0, the root included. */
function laidOut(doc: Document): boolean {
  const root = doc.documentElement;
  return !!root && (root.clientWidth > 0 || root.clientHeight > 0);
}
const sized = (r: DOMRect) => r.width > 0 || r.height > 0;

/** The source's `width > 0 && height > 0` where the page has layout; `isHidden` everywhere. */
function visible(el: Element): boolean {
  if (isHidden(el as HTMLElement)) return false;
  if (!laidOut(el.ownerDocument)) return true;
  const r = el.getBoundingClientRect();
  return r.width > 0 && r.height > 0;
}

/** An input a code may be typed into: shown, enabled, editable, not ours and not a trap. */
function usable(el: Element): el is HTMLInputElement {
  return isInput(el) && typeOf(el) !== "hidden" && !el.disabled && !el.readOnly && safe(el) && visible(el);
}

function sortByDom<T extends Node>(els: T[]): T[] {
  return els.sort((a, b) => (a.compareDocumentPosition(b) & FOLLOWING ? -1 : 1));
}

/** The page's text, as the source read it (`body.innerText || body.textContent`), less anything of Kestrel's inside the body. */
function pageText(doc: Document): string {
  const body = doc.body;
  if (!body) return "";
  let t = body.innerText || body.textContent || "";
  // Kestrel's panel hangs under <html>, outside the body; anything of ours that is inside it is not the page speaking.
  body.querySelectorAll(`[${UI_ATTR}]`).forEach((ui) => {
    const own = (ui as HTMLElement).innerText || ui.textContent || "";
    if (own.trim()) t = t.split(own).join(" ");
  });
  return t;
}

/** Evaluated at most once: the section-text check reads the whole page, and some loops ask it per input. */
function once(fn: () => boolean): () => boolean {
  let v: boolean | undefined;
  return () => (v ??= fn());
}

// ---- field detection (ats_content.js lines 348-519) ----------------------------------------------------

function isOtpFillTarget(el: Element | null | undefined): boolean {
  if (!el) return false;
  if (el.localName === "textarea") return true;
  if (isInput(el)) return EDITABLE.has(typeOf(el));
  return !!(el as HTMLElement).isContentEditable;
}

function getElementHints(el: Element): string {
  const e = el as HTMLInputElement;
  const labels: string[] = [];
  if (el.id) rootOf(el).querySelectorAll(`label[for="${cssEscape(el.id)}"]`).forEach((l) => labels.push(l.textContent || ""));
  const wrap = el.closest("label");
  if (wrap) labels.push(wrap.textContent || "");
  return [el.id, e.name, el.getAttribute("autocomplete"), e.inputMode || el.getAttribute("inputmode"), e.placeholder,
    el.getAttribute("aria-label"), el.getAttribute("aria-describedby"), el.getAttribute("aria-labelledby"), ...labels].filter(Boolean).join(" ");
}

/** A box that says it is for a one-time code: `autocomplete="one-time-code"`, a label or name saying so, a 4-8 digit box, or a Workday-style one-character slot under a "verify your identity" heading. */
export function isLikelyOtpField(el: Element): boolean {
  if (!isOtpFillTarget(el) || !safe(el)) return false;
  if ((el.getAttribute("autocomplete") || "").toLowerCase() === "one-time-code") return true;

  if (OTP_FIELD_PATTERN.test(getElementHints(el))) return true;

  if (isInput(el)) {
    const ml = Number(el.maxLength || 0);
    const numericMode = ["numeric", "decimal", "tel"].includes(modeOf(el)) || ["tel", "number"].includes(typeOf(el));
    if (numericMode && ml >= 4 && ml <= 8) return true;

    // Workday-style tiny single-char slots. A box with no size is not tiny where the page has layout (it is not
    // shown); without layout its size is unknown and does not rule it out.
    const r = el.getBoundingClientRect();
    const tiny = (sized(r) ? r.width <= 90 : !laidOut(el.ownerDocument)) && (ml === 1 || ml === 0);
    if (tiny) {
      const doc = el.ownerDocument;
      const ctx = (doc.title + " " + (doc.querySelector('h1,h2,[class*="heading"],[class*="title"]')?.textContent || "")).toLowerCase();
      if (/confirm.*identity|verify.*identity|verification\s*code|enter.*code|security\s*code|one.time/i.test(ctx)) return true;
    }
  }
  return false;
}

/** The page says a code was sent, or asks for one ("Enter the 8-character code", "Security code required"). */
export function hasOtpSectionText(doc: Document): boolean {
  return OTP_SECTION_PATTERN.test(pageText(doc));
}

/** The box the code goes in (the first, for a row of one-character boxes), or null. */
export function findVisibleOtpField(doc: Document): HTMLInputElement | null {
  const section = once(() => hasOtpSectionText(doc));
  const sectionField = findOtpInputFromSection(doc, section);
  if (sectionField) return sectionField;

  const inputs = allInputs(doc);
  for (const el of inputs) {
    if (isLikelyOtpField(el) && usable(el)) return el;
  }

  if (!section()) return null;
  const singleCharInputs = sortByDom(inputs.filter((el) => isSingleChar(el, section)));
  if (singleCharInputs.length >= 4) return singleCharInputs[0];
  return null;
}

function findOtpInputFromSection(doc: Document, section: () => boolean): HTMLInputElement | null {
  if (!section()) return null;

  const textEls = deepQueryAll<HTMLElement>(doc, "label, legend, h1, h2, h3, p, div, span")
    .filter((el) => {
      if (inOwnUi(el)) return false;
      const t = (el.textContent || "").replace(/\s+/g, " ").trim();
      return t.length <= 500 && OTP_SECTION_PATTERN.test(t) && visible(el);
    })
    .sort((a, b) => {
      const ar = a.getBoundingClientRect();
      const br = b.getBoundingClientRect();
      return ar.top - br.top || ar.left - br.left;
    });

  const labelRect = textEls[0]?.getBoundingClientRect();
  // Without layout nothing is "above" anything. The sentence itself (the innermost element saying it) stands in
  // for its position: a box that comes before it in the page is above it.
  const anchor = labelRect && !sized(labelRect) ? textEls.find((el) => !textEls.some((o) => o !== el && el.contains(o))) : undefined;
  const candidates = sortByDom(allInputs(doc).filter((el) => {
    if (!usable(el)) return false;
    if (!["text", "tel", "number", "password", "search"].includes(typeOf(el))) return false;
    const rect = el.getBoundingClientRect();
    if (sized(rect) && (rect.width > 140 || rect.height < 20)) return false;
    if (labelRect && sized(labelRect)) {
      if (sized(rect) && rect.top < labelRect.top - 20) return false;
    } else if (anchor && anchor.compareDocumentPosition(el) & PRECEDING) return false;
    return true;
  }));

  // Rows of boxes by their height on the page; with no layout every top is 0 and they are one row.
  const rows = new Map<number, HTMLInputElement[]>();
  for (const input of candidates) {
    const key = Math.round(input.getBoundingClientRect().top / 24);
    const row = rows.get(key) || [];
    row.push(input);
    rows.set(key, row);
  }

  for (const row of rows.values()) {
    const sorted = sortByDom(row);
    if (sorted.length >= 4) return sorted[0];
  }

  return candidates[0] || null;
}

function isSingleChar(el: Element, section: () => boolean): el is HTMLInputElement {
  if (!usable(el)) return false;
  const ml = Number(el.maxLength || 0);
  const type = typeOf(el);
  const mode = modeOf(el);
  const rect = el.getBoundingClientRect();
  // The source's `visual` (0 < width <= 115) plays two parts. As a limit ("and narrow"), an unknown size passes it;
  // as the only evidence ("numeric, and narrow"), it counts only when the size is known.
  const fits = !sized(rect) || rect.width <= 115;
  const narrow = sized(rect) && rect.width <= 115;
  const numeric = ["numeric", "decimal", "tel"].includes(mode) || ["tel", "number", "password"].includes(type);
  if (numeric && (ml === 1 || el.size === 1 || narrow)) return true;
  if (type === "text" && ml === 1 && fits) return true;
  if (["text", "tel", "password", "number"].includes(type) && fits && (ml === 0 || ml === 1) && section()) return true;
  return false;
}

/** One box of a row that takes the code one character per box (Workday, Oracle, Greenhouse's newer form). */
export function isSingleCharInput(el: Element): boolean {
  return isSingleChar(el, once(() => hasOtpSectionText(el.ownerDocument)));
}

/** The row of one-character boxes `active` belongs to, as many as the code has characters, in page order. Empty when it is not one of a row. */
export function findSplitInputs(active: HTMLInputElement, otp: string): HTMLInputElement[] {
  if (!isInput(active)) return [];
  const section = once(() => hasOtpSectionText(active.ownerDocument));
  const single = (el: Element): el is HTMLInputElement => isSingleChar(el, section);
  if (!single(active)) return [];
  const p = active.parentElement;
  const containers = [
    active.closest("form"), active.closest("[role='group']"), active.closest("fieldset"),
    p, p?.parentElement, p?.parentElement?.parentElement,
  ].filter((c): c is Element => !!c);

  for (const c of containers) {
    const cands = sortByDom(deepQueryAll<HTMLInputElement>(c, "input").filter(single));
    if (cands.length >= otp.length && cands.includes(active)) return cands.slice(0, otp.length);
  }

  const all = sortByDom(allInputs(active.ownerDocument).filter(single));
  const idx = all.indexOf(active);
  if (idx === -1) return [];
  const nearby = all.slice(Math.max(0, idx - otp.length + 1), idx + otp.length);
  const activeRect = active.getBoundingClientRect();
  const sameLine = nearby.filter((c) => {
    const r = c.getBoundingClientRect();
    // No layout: no tops to compare, and the boxes count as one row.
    if (!sized(activeRect) || !sized(r)) return true;
    return Math.abs(r.top - activeRect.top) < Math.max(activeRect.height, r.height) * 2.5;
  });
  return sameLine.length >= otp.length ? sortByDom(sameLine).slice(0, otp.length) : [];
}

/** A code prompt is showing in this document: OTP section text (or the email-sent sentence) and a usable code field. */
export function otpPromptShowing(doc: Document): boolean {
  const t = pageText(doc);
  if (!OTP_SECTION_PATTERN.test(t) && !OTP_EMAIL_SENT_PATTERN.test(t)) return false;
  return !!findVisibleOtpField(doc);
}

// ---- employer names (ats_content.js lines 2376-2440) ---------------------------------------------------

export function cleanCompanyHint(value = ""): string {
  let t = String(value)
    .replace(/\s+/g, " ")
    .replace(/[|•]+/g, " ")
    .trim();

  const companyPatterns = [
    /\bsecurity\s+code\s+for\s+your\s+application\s+to\s+(.+)$/i,
    /\bapplication\s+(?:to|for|at)\s+(.+)$/i,
    /\bapplying\s+to\s+(.+)$/i,
    /\bthank you(?:\s+\w+){0,6}\s+for applying\s+to\s+(.+)$/i,
    /\bview more jobs at\s+(.+)$/i,
  ];
  for (const re of companyPatterns) {
    const match = t.match(re);
    if (match?.[1]) {
      t = match[1];
      break;
    }
  }

  const titleAtCompany = t.match(/\bat\s+([A-Za-z0-9][A-Za-z0-9 .,&'’:+-]{2,90})$/i);
  if (titleAtCompany && /\b(product|program|project|manager|owner|lead|director|engineer|analyst|role|position|household)\b/i.test(t)) {
    t = titleAtCompany[1];
  }

  return t
    .replace(/^\s*(?:for|at)\s*,?\s*/i, " ")
    .replace(/\b(?:greenhouse recruiting|application site|security code|verification code|job application|job application started|autofill|skip|senior|sr\.?|technical|data|ai|product|program|project|manager|owner|lead|director|remote|hybrid|onsite|full-time)\b/gi, " ")
    .replace(/\b(?:incorporated|inc\.?|llc|l\.l\.c\.|corp\.?|corporation|company)\b$/i, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 90);
}

/** Employer names from the page: title, og/twitter title, logo alt, headings, "application to X" phrases (source's getOtpCompanyHints). */
export function getOtpCompanyHints(doc: Document): string[] {
  const hints: string[] = [];
  const add = (value: string) => {
    const cleaned = cleanCompanyHint(value);
    if (!cleaned || cleaned.length < 3) return;
    if (/^(greenhouse|greenhouse recruiting|lever|ashby|jobright|bubble|application site)$/i.test(cleaned)) return;
    if (!hints.some((h) => h.toLowerCase() === cleaned.toLowerCase())) hints.push(cleaned);
  };

  add(doc.title);
  doc.querySelectorAll('meta[property="og:title"], meta[name="twitter:title"]').forEach((meta) => add(meta.getAttribute("content") || ""));
  deepQueryAll<HTMLElement>(doc, 'img[alt], h1, h2, h3, [class*="logo"], [class*="company"], [data-testid*="company"]')
    .filter((el) => !inOwnUi(el) && visible(el))
    .slice(0, 18)
    .forEach((el) => add(el.getAttribute("alt") || el.textContent || ""));

  const bodyText = pageText(doc);
  [
    /\bapplication\s+to\s+([A-Za-z0-9 .,&'’:+-]{2,90})/i,
    /\bapplying\s+to\s+([A-Za-z0-9 .,&'’:+-]{2,90})/i,
    /\bthank you(?:\s+\w+){0,5}\s+for applying\s+to\s+([A-Za-z0-9 .,&'’:+-]{2,90})/i,
    /\bview more jobs at\s+([A-Za-z0-9 .,&'’:+-]{2,90})/i,
    /\babout\s+([A-Za-z0-9 .,&'’:+-]{2,90})(?:,?\s+(?:inc|llc|corp|corporation|company)\b|[.\n])/i,
  ].forEach((re) => {
    const match = bodyText.match(re);
    if (match?.[1]) add(match[1]);
  });

  return hints.slice(0, 10);
}

// ---- typing the code (ats_content.js lines 2142-2206) --------------------------------------------------

const alnum = (s: string) => s.replace(/[^0-9a-z]/gi, "");
/** The box(es) read back the code: exactly, or once the separators a box adds by itself ("123-456") are set aside. Case counts. */
const readsBack = (read: string, code: string) => read === code || (alnum(code) !== "" && alnum(read) === alnum(code));

/** The focused element, inside open shadow roots too. */
function activeIn(doc: Document): Element | null {
  let a: Element | null = doc.activeElement;
  while (a?.shadowRoot?.activeElement) a = a.shadowRoot.activeElement;
  return a;
}

const fillable = (el: Element | null | undefined): el is HTMLInputElement => isInput(el) && EDITABLE.has(typeOf(el)) && usable(el);

/** The inputs that sit beside this one as equals: same type and class, in the nearest container holding several (account.ts). */
function sameRow(box: HTMLInputElement, inputs: HTMLInputElement[]): HTMLInputElement[] {
  const like = (i: HTMLInputElement) => i.type === box.type && i.className === box.className && i.type !== "password" && i.type !== "email";
  for (let p = box.parentElement, d = 0; p && d < 4; p = p.parentElement, d++) {
    const scope = p;
    const row = inputs.filter((i) => scope.contains(i) && like(i));
    if (row.length >= 4) return row.length <= 8 ? row : [];
  }
  return [];
}

/**
 * Types the code key by key, the way a person does: one character, then wherever the page moved the focus
 * (code widgets jump to the next box by themselves), else the next box of the row. Mirrors account.ts `keyIn`.
 */
async function keyIn(start: HTMLInputElement, code: string, row?: HTMLInputElement[]): Promise<boolean> {
  const doc = start.ownerDocument;
  let el: HTMLInputElement = start;
  // Whatever the first attempt left in the boxes would be typed after.
  for (const b of row ?? [start]) setText(b, "");
  for (const ch of code) {
    typeKeys(el, ch, { clear: false });
    await sleep(60);
    const next = activeIn(doc);
    if (isInput(next) && next !== el && !next.value && safe(next)) el = next;
    else if (row) {
      const i = row.indexOf(el);
      if (i >= 0 && i + 1 < row.length && el.value) el = row[i + 1];
    }
  }
  const read = row ? row.map((b) => b.value).join("") : start.value;
  if (readsBack(read, code)) return true;
  return !row && readsBack(sameRow(start, allInputs(doc).filter(safe)).map((b) => b.value).join(""), code);
}

/** Types the code (one box, or one character per box) and returns whether the box(es) read it back. Case is kept. */
export async function fillOtp(doc: Document, otp: string, target?: HTMLInputElement | null): Promise<boolean> {
  if (!otp) return false;
  // The box asked for; else the code box the person (or the page) has focused; else the one the page shows.
  let box: HTMLInputElement | null = fillable(target) ? target : null;
  if (!box) {
    const active = activeIn(doc);
    if (fillable(active) && isLikelyOtpField(active)) box = active;
  }
  box ??= findVisibleOtpField(doc);
  if (!box || !box.isConnected) return false;

  const split = findSplitInputs(box, otp);
  if (split.length >= otp.length) {
    for (let i = 0; i < split.length; i++) {
      setText(split[i], otp[i] || "");
      await sleep(40);
    }
    if (readsBack(split.map((b) => b.value).join(""), otp)) return true;
    return keyIn(split[0], otp, split);
  }
  setText(box, otp);
  if (readsBack(box.value, otp)) return true;
  return keyIn(box, otp);
}

// ---- a code turned down (reference: retryInvalidOtpIfNeeded) -------------------------------------------

/** The page says the code was wrong or has expired. */
export function hasInvalidOtpText(doc: Document): boolean {
  return INVALID_OTP_PATTERN.test(pageText(doc));
}

/**
 * Empties the code box, or the row of boxes, before another code goes in. `length` is the last code's; without it
 * the longest row of 8 down to 4 boxes is cleared (the source assumed 8, which cleared only the first of 6 boxes).
 */
export function clearOtpFields(doc: Document, length?: number): void {
  const target = findVisibleOtpField(doc);
  if (!target) return;
  let split: HTMLInputElement[] = [];
  if (length) split = findSplitInputs(target, "0".repeat(length));
  else for (let n = 8; n >= 4 && !split.length; n--) split = findSplitInputs(target, "0".repeat(n));
  const fields = split.length ? split : [target];
  for (const field of fields) {
    try { setText(field, ""); } catch { /* detached by the page meanwhile */ }
  }
}

// ---- the page's own button -----------------------------------------------------------------------------

const BUTTONS = "button, input[type='submit'], [role='button']";
const GO_ON = /^(submit|verify|confirm|continue|next)\b/i;

/** Switched off: disabled, aria-disabled, or a class saying so (a Tailwind variant such as `disabled:opacity-50` does not). */
function switchedOff(el: HTMLElement): boolean {
  return (el as HTMLButtonElement).disabled === true || el.getAttribute("aria-disabled") === "true"
    || Array.from(el.classList).some((c) => !c.includes(":") && /disabled/i.test(c));
}

/** `el` is inside `scope`, through shadow roots. */
function within(scope: Node, el: Element): boolean {
  for (let n: Element | null = el; n; n = n.parentElement ?? ((n.getRootNode() as ShadowRoot).host ?? null)) {
    if (n === scope) return true;
  }
  return false;
}

/** The page's own button that sends the code: a visible, enabled control saying Submit / Verify / Confirm / Continue / Next near the code field; the source's findSubmitButton (text includes "submit", lowest on the page) first. Null if none. */
export function findOtpSubmitButton(doc: Document, near?: Element | null): HTMLElement | null {
  const shown = (el: HTMLElement) => !inOwnUi(el) && visible(el);

  // The source's findSubmitButton: whatever says "submit", the lowest on the page (with no layout, the last).
  // When that one is switched off the page is not ready: null, and the caller looks again (the source waited on it).
  const submits = deepQueryAll<HTMLElement>(doc, BUTTONS)
    .filter((el) => shown(el) && `${(el as HTMLInputElement).value || ""} ${el.textContent || ""} ${el.getAttribute("aria-label") || ""}`.toLowerCase().includes("submit"))
    .map((el, i) => ({ el, i, bottom: el.getBoundingClientRect().bottom }))
    .sort((a, b) => b.bottom - a.bottom || b.i - a.i);
  if (submits.length) return switchedOff(submits[0].el) ? null : submits[0].el;

  // Verify / Confirm / Continue / Next, in the nearest container of the code box that has one; after the box if it can be.
  const label = (el: HTMLElement) => ((isInput(el) ? el.value : text(el)) || el.getAttribute("aria-label") || el.getAttribute("title") || "").replace(/\s+/g, " ").trim();
  const buttons = deepQueryAll<HTMLElement>(doc, `${BUTTONS}, input[type='button']`).filter((el) => {
    const l = label(el);
    return l.length <= 40 && GO_ON.test(l) && !OTHER_SERVICE.test(l) && shown(el) && !switchedOff(el);
  });
  if (!buttons.length) return null;
  const field = near ?? findVisibleOtpField(doc);
  if (!field) return buttons[0];
  for (let n: Element | null = field.parentElement ?? ((field.getRootNode() as ShadowRoot).host ?? null); n; n = n.parentElement ?? ((n.getRootNode() as ShadowRoot).host ?? null)) {
    const scope = n;
    const here = buttons.filter((b) => within(scope, b));
    if (here.length) return here.find((b) => field.compareDocumentPosition(b) & FOLLOWING) ?? here[0];
  }
  return buttons.find((b) => field.compareDocumentPosition(b) & FOLLOWING) ?? buttons[0];
}
