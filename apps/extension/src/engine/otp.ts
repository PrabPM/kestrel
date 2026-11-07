/**
 * Reading the one-time code an application site emails the candidate (Greenhouse's "security code" at Submit,
 * and the like), ported faithfully from the owner's older extension (PrabPM/jobright-autoskip, background.js,
 * the Gmail side of its OTP autofill). Every rule below was added there after a real email broke the
 * version before it, so the regexes, the order of the checks and the stop words are kept exactly as they were:
 * change them only with a real message that needs it.
 *
 * Pure functions: the mailbox is read elsewhere. `pickOtp` is the selection loop of the source's
 * fetchLatestOtp (newest first, recent only, this company's only) over messages already read, together with
 * the source's refusal to guess when it does not know which company the code is for.
 *
 * Codes are case-sensitive (Greenhouse's "OZiancJR"): a code is never lowercased. Nothing here logs a message.
 */

export const OTP_SEARCH_QUERY = 'newer_than:1d (from:greenhouse-mail.io OR "security code" OR "verification code" OR otp OR "one-time" OR passcode)';
export const OTP_WINDOW_MS = 60 * 60 * 1000;
export const OTP_PATTERN = /(?<!\d)\d{4,8}(?!\d)/;
export const OTP_ALPHANUM_PATTERN = /\b([A-Za-z0-9]{4,8}|[A-Za-z0-9]{3,4}[-\s][A-Za-z0-9]{3,4})\b/;
export const OTP_CONTEXT_PATTERN = /\b(otp|one[-\s]?time|verification|verify|security|auth|authentication|passcode|code)\b/i;
export const OTP_COMPANY_HINT_MAX = 10;

/** Words that look like a code to the patterns above but never are one. */
export const OTP_TOKEN_STOP_WORDS: ReadonlySet<string> = new Set([
  "code", "copy", "paste", "after", "enter", "submit", "security", "verify",
  "inbox", "greenhouse", "recruiting", "application", "manufacturing",
  "linkedin", "youtube", "facebook", "build",
  // Common words from OTP email subjects that could be mistaken for codes
  "your", "this", "that", "with", "from", "into", "over", "once", "more",
  "team", "here", "also", "done", "sent", "role", "site", "next", "step",
  "form", "link", "back", "open", "just", "them", "they", "when", "what",
  // Short/common words that appear in subjects near company names
  "to2k", "for2k", "the2k",
]);

// ─── Company hints ───

/** The employer's name out of a page title, a heading or a phrase such as "your application to Toast". */
export function cleanOtpCompanyHint(value: string): string {
  let text = String(value)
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
    const match = text.match(re);
    if (match?.[1]) {
      text = match[1];
      break;
    }
  }

  const titleAtCompany = text.match(/\bat\s+([A-Za-z0-9][A-Za-z0-9 .,&'’:+-]{2,80})$/i);
  if (titleAtCompany && /\b(product|program|project|manager|owner|lead|director|engineer|analyst|role|position|household)\b/i.test(text)) {
    text = titleAtCompany[1];
  }

  return text
    .replace(/^\s*(?:for|at)\s*,?\s*/i, " ")
    .replace(/\s+-\s+gmail$/i, " ")
    .replace(/\s+inbox\s*$/i, " ")
    .replace(/\b(?:job application started|autofill|skip|senior|sr\.?|technical|data|ai|product|program|project|manager|owner|lead|director|remote|hybrid|onsite|full-time|application site)\b/gi, " ")
    .replace(/\b(?:incorporated|inc\.?|llc|l\.l\.c\.|corp\.?|corporation|company)\b$/i, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 90);
}

/** Lowercase letters and digits only ("&" read as "and"): how names and messages are compared. */
export function normalizeOtpSearchText(value: string): string {
  return String(value)
    .toLowerCase()
    .replace(/&/g, "and")
    .replace(/[^a-z0-9]+/g, "");
}

export function normalizeOtpCompany(value: string): string {
  return normalizeOtpSearchText(cleanOtpCompanyHint(value));
}

/** The usable company hints: cleaned, at least 3 characters, never an ATS's own name or a lone stop word, no repeats, at most 10. */
export function normalizeOtpCompanyHints(values: string[]): string[] {
  const out: string[] = [];
  for (const value of values || []) {
    const cleaned = cleanOtpCompanyHint(value);
    const norm = normalizeOtpCompany(cleaned);
    if (!cleaned || norm.length < 3) continue;
    if (/^(greenhouse|greenhouse recruiting|security code|verification code|application site|lever|ashby|jobright|bubble)$/i.test(cleaned)) continue;
    const tokens = String(cleaned).split(/[^A-Za-z0-9]+/).filter(Boolean);
    if (tokens.length === 1 && OTP_TOKEN_STOP_WORDS.has(tokens[0].toLowerCase())) continue;
    if (!out.some((existing) => normalizeOtpCompany(existing) === norm)) out.push(cleaned);
    if (out.length >= OTP_COMPANY_HINT_MAX) break;
  }
  return out;
}

// ─── Message parsing ───

export interface GmailPart {
  mimeType?: string;
  body?: { data?: string };
  parts?: GmailPart[];
  headers?: Array<{ name: string; value: string }>;
}

/** Gmail's base64url body data as UTF-8 text. Works in the service worker and in Node (both have atob and TextDecoder). */
export function base64UrlDecode(value: string): string {
  const n = value.replace(/-/g, "+").replace(/_/g, "/");
  const p = n.padEnd(Math.ceil(n.length / 4) * 4, "=");
  return new TextDecoder("utf-8").decode(Uint8Array.from(atob(p), (c) => c.charCodeAt(0)));
}

export function getHeader(headers: Array<{ name: string; value: string }> | undefined, name: string): string {
  return (headers ?? []).find((h) => h.name?.toLowerCase() === name.toLowerCase())?.value || "";
}

export function collectBodyParts(payload: GmailPart | undefined, out: Array<{ mimeType: string; data: string }> = []): Array<{ mimeType: string; data: string }> {
  if (!payload) return out;
  if (payload.body?.data) out.push({ mimeType: payload.mimeType || "", data: payload.body.data });
  for (const part of payload.parts || []) collectBodyParts(part, out);
  return out;
}

export function stripHtml(html: string): string {
  return html
    .replace(/<style[\s\S]*?<\/style>/gi, " ").replace(/<script[\s\S]*?<\/script>/gi, " ")
    .replace(/<[^>]+>/g, " ").replace(/&nbsp;/gi, " ").replace(/&amp;/gi, "&")
    .replace(/&#(\d+);/g, (_, c: string) => String.fromCharCode(Number(c))).replace(/\s+/g, " ").trim();
}

/** A Gmail API message (format=full) as text: plain parts first, then the HTML parts stripped, then any others. */
export function extractMessageText(message: { payload?: GmailPart }): string {
  const parts = collectBodyParts(message.payload);
  return [...parts.filter((p) => p.mimeType.includes("text/plain")),
          ...parts.filter((p) => p.mimeType.includes("text/html")),
          ...parts.filter((p) => !p.mimeType.includes("text/plain") && !p.mimeType.includes("text/html"))]
    .map((p) => { const d = base64UrlDecode(p.data); return p.mimeType.includes("text/html") ? stripHtml(d) : d; })
    .join("\n");
}

/** For Kestrel's already-decoded messages: plain text first, then the HTML stripped (same order as extractMessageText). */
export function messageText(m: { text: string; html: string }): string {
  const out: string[] = [];
  if (m.text) out.push(m.text);
  if (m.html) out.push(stripHtml(m.html));
  return out.join("\n");
}

// ─── Finding the code ───

export function normalizeOtpToken(raw: string): string {
  return String(raw).replace(/[-\s]/g, "").trim();
}

export function isLikelyOtpToken(raw: string, companyHints: string[] = []): boolean {
  const token = normalizeOtpToken(raw);
  if (!/^[A-Za-z0-9]{4,8}$/.test(token)) return false;
  const lower = token.toLowerCase();
  if (OTP_TOKEN_STOP_WORDS.has(lower)) return false;
  if (/^(19|20)\d{2}$/.test(token) || /^\d{10,}$/.test(token)) return false;

  const normalizedToken = normalizeOtpCompany(token);
  // Reject if token matches any company hint (whole or token-level)
  if (normalizedToken && companyHints.length) {
    if (companyHints.some((h) => {
      const normHint = normalizeOtpCompany(h);
      // Reject if hint contains this token, or token contains hint
      if (normHint.includes(normalizedToken) || normalizedToken.includes(normHint)) return true;
      // Also reject on per-word level: any hint word >= 3 chars that matches this token
      return String(h).split(/[^A-Za-z0-9]+/)
        .map((t) => normalizeOtpSearchText(t))
        .some((t) => t.length >= 3 && t === normalizedToken);
    })) return false;
  }

  const hasDigit = /\d/.test(token);
  const hasUpper = /[A-Z]/.test(token);
  const hasLower = /[a-z]/.test(token);
  const titleCaseWord = /^[A-Z][a-z]{3,7}$/.test(token);

  if (/^\d+$/.test(token)) return token.length >= 4 && token.length <= 8;
  if (titleCaseWord) return false;
  // Pure-alpha tokens without digits: only accept if they look like a real code.
  // - All-uppercase 6-8 chars: e.g. ABCXYZ — plausible code
  // - Mixed-case exactly 8 chars: e.g. OZiancJR (Greenhouse 8-char OTP format) — allow
  // - Mixed-case 4-7 chars (e.g. 'toFlip', 'Lever'): reject — too likely a word/company name
  if (!hasDigit) {
    if (token.length === 8 && hasUpper && hasLower) return true; // Greenhouse 8-char mixed-case OTPs
    if (token.length >= 6 && /^[A-Z]{6,8}$/.test(token)) return true; // all-caps codes
    return false;
  }
  return hasUpper || hasLower || token.length >= 4;
}

export function firstOtpCandidateFromText(text: string, companyHints: string[] = []): string | null {
  const alphanumG = new RegExp(OTP_ALPHANUM_PATTERN.source, "g");
  for (const match of text.matchAll(alphanumG)) {
    const cand = match[1] || match[0];
    if (isLikelyOtpToken(cand, companyHints)) return normalizeOtpToken(cand);
  }
  const num = text.match(OTP_PATTERN)?.[0];
  return num && isLikelyOtpToken(num, companyHints) ? num : null;
}

export function extractOtp(text: string, companyHints: string[] = []): string | null {
  if (!OTP_CONTEXT_PATTERN.test(text)) return null;
  const cleaned = text
    .replace(/(?:©|\(c\)|copyright)\s*\d{4}/gi, "")
    .replace(/\b(19|20)\d{2}\b/g, "")
    .replace(/\d{10,}/g, "");

  const lines = cleaned
    .split(/\r?\n+/)
    .map((line) => line.replace(/\s+/g, " ").trim())
    .filter(Boolean);

  for (let i = 0; i < lines.length; i++) {
    const triggerMatch = lines[i].match(/\b(copy\s+and\s+paste\s+this\s+code|security\s+code|verification\s+code|enter\s+the\s+code|your\s+code)\b/i);
    if (!triggerMatch) continue;
    const windowText = lines.slice(i, i + 7).join("\n");
    // Strip only the trigger phrase (not the entire line) so the OTP that
    // follows the phrase on the same line is preserved.  Greenhouse HTML
    // emails collapse to a single line after stripHtml, so the OTP sits
    // right after the phrase on lines[i].
    const afterTrigger = windowText.slice(windowText.indexOf(triggerMatch[0]) + triggerMatch[0].length);
    const candidate = firstOtpCandidateFromText(afterTrigger, companyHints) ||
      firstOtpCandidateFromText(windowText, companyHints);
    if (candidate) return candidate;
  }

  const explicitWindows = [
    /\bcopy\s+and\s+paste\s+this\s+code\b[\s\S]{0,220}/i,
    /\bsecurity\s+code\b[\s\S]{0,220}/i,
    /\bverification\s+code\b[\s\S]{0,220}/i,
    /\byour\s+code\b[\s\S]{0,160}/i,
  ];
  for (const re of explicitWindows) {
    const win = cleaned.match(re)?.[0];
    const candidate = win && firstOtpCandidateFromText(win, companyHints);
    if (candidate) return candidate;
  }

  const windows: Array<{ raw: string; cleaned: string }> = [];
  let m: RegExpExecArray | null;
  const re = /\b(otp|one[-\s]?time|verification|verify|security|auth|authentication|passcode|code)\b/gi;
  while ((m = re.exec(text)) !== null) {
    const s = Math.max(0, m.index - 80), e = Math.min(text.length, m.index + 250);
    windows.push({ raw: text.slice(s, e), cleaned: cleaned.slice(s, e) });
  }

  for (const { raw, cleaned: win } of windows) {
    const candidate = firstOtpCandidateFromText(raw, companyHints) ||
      firstOtpCandidateFromText(win, companyHints);
    if (candidate) return candidate;
  }
  const fallback = cleaned.match(OTP_PATTERN)?.[0];
  return fallback && isLikelyOtpToken(fallback, companyHints) ? fallback : null;
}

/** Received within OTP_WINDOW_MS of `now` (the source's isRecentMessage, on Kestrel's receivedAt). */
export function isRecentOtpMessage(receivedAt: number, now: number = Date.now()): boolean {
  const d = Number(receivedAt || 0);
  return d > 0 && now - d <= OTP_WINDOW_MS;
}

/** Does the message name this company? With no usable hints, any message does (pickOtp refuses before that). */
export function otpMessageMatchesCompanyHints(messageText: string, companyHints: string[] = []): boolean {
  const hints = normalizeOtpCompanyHints(companyHints);
  if (!hints.length) return true;
  const normalizedMessage = normalizeOtpSearchText(messageText);
  if (!normalizedMessage) return false;
  return hints.some((hint) => {
    const normalizedHint = normalizeOtpCompany(hint);
    const tokens = String(hint)
      .split(/[^A-Za-z0-9]+/)
      .map(normalizeOtpSearchText)
      .filter((token) => token.length >= 4 && !/^(product|manager|senior|technical|remote|hybrid|onsite|fulltime|household)$/.test(token));
    return normalizedHint.length >= 3 &&
      (normalizedMessage.includes(normalizedHint) || tokens.some((token) => normalizedMessage.includes(token)));
  });
}

// ─── Choosing the message ───

/** One message as Kestrel holds it. */
export interface OtpMessage {
  id: string;
  receivedAt: number;
  /** The sender header ("TA Team - Black Box <talent.acquisitionteam@blackbox.com>"): used to tell whose message it is, never read for the code. */
  from?: string;
  subject: string;
  text: string;
  html: string;
}

export type OtpPick =
  | { otp: string; messageId: string; seenMessageIds: string[] }
  | { otp: null; reason: string; seenMessageIds: string[] };

/** The skew allowed before `baselineTimestamp`: a message stamped up to a minute before it still counts. */
const BASELINE_SKEW_MS = 60_000;

/**
 * The selection loop of the source's fetchLatestOtp + the refusal of AUTO_FETCH_OTP, as a pure function over
 * messages already read: newest first; skip ignored ids; skip messages older than baselineTimestamp - 60s
 * (when baselineTimestamp > 0); skip messages older than OTP_WINDOW_MS before `now` (stale); require
 * otpMessageMatchesCompanyHints(from + "\n" + subject + "\n" + text); then extractOtp(text + "\n" + subject, hints).
 * The sender only helps tell whose message it is: it is never read for the code.
 * Company hints are REQUIRED: with no usable hints (after normalizeOtpCompanyHints) it returns
 * { otp: null, reason: "No company context available for safe OTP matching.", seenMessageIds }.
 * The "no code" reasons use the source's wording (company mismatch / not recent enough / no OTP detected / none found).
 * seenMessageIds = ids of every message passed in.
 */
export function pickOtp(
  messages: OtpMessage[],
  opts: {
    companyHints: string[]; ignoreMessageIds?: string[]; baselineTimestamp?: number; now?: number;
    /** The reader for the code (default: the source's extractOtp). Kestrel puts its own exact rules in front (mail.ts `readCode`). */
    extract?: (text: string, hints: string[]) => string | null;
  },
): OtpPick {
  const seenMessageIds = messages.map((m) => m.id);
  const hints = normalizeOtpCompanyHints(opts.companyHints ?? []);
  if (!hints.length) return { otp: null, reason: "No company context available for safe OTP matching.", seenMessageIds };

  const ignoreSet = new Set(opts.ignoreMessageIds ?? []);
  const baselineTimestamp = opts.baselineTimestamp ?? 0;
  const now = opts.now ?? Date.now();
  let stale = 0;
  let codeMissing = 0;
  let companyMismatch = 0;

  const detailed = [...messages].sort((a, b) => Number(b.receivedAt || 0) - Number(a.receivedAt || 0));
  for (const message of detailed) {
    if (ignoreSet.has(message.id)) continue;
    if (baselineTimestamp > 0 && Number(message.receivedAt || 0) < baselineTimestamp - BASELINE_SKEW_MS) continue;
    if (!isRecentOtpMessage(message.receivedAt, now)) { stale++; continue; }
    const subject = message.subject || "";
    const bodyText = messageText(message);
    // The hints as given (it cleans them itself, as in the source); extraction gets the cleaned list, so a
    // hint that cleans to nothing ("Remote") can never make every token look like the company's name.
    if (!otpMessageMatchesCompanyHints(`${message.from ?? ""}\n${subject}\n${bodyText}`, opts.companyHints)) {
      companyMismatch++;
      continue;
    }
    const otp = (opts.extract ?? extractOtp)(`${bodyText}\n${subject}`, hints);
    if (otp) return { otp, messageId: message.id, seenMessageIds };
    codeMissing++;
  }

  const reason = companyMismatch > 0 ? `Found ${companyMismatch} recent OTP email(s), but none matched this company.`
    : stale > 0 ? `Found ${stale} candidate email(s) but none were recent enough.`
    : codeMissing > 0 ? `Found ${codeMissing} recent email(s) but no OTP detected.`
    : "No recent OTP email found.";
  return { otp: null, reason, seenMessageIds };
}
