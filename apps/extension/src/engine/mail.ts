/**
 * Reading the email an employer's site sends to confirm the candidate's address: Workday's "Verify your
 * candidate account" link, Oracle Recruiting's "Confirm your identity" code. Pure functions, so they can be
 * tested on real messages (test/fixtures/mail) without a mailbox.
 *
 * What may be taken from a message, and what never is:
 *   - only messages that arrived after Kestrel asked the site to send one (`since`), and not long after;
 *   - a link only when it points at the very site the candidate is applying on (the same host), so a
 *     message can never send the browser anywhere else;
 *   - a code only from a message that says it is a verification code, and that belongs to this site
 *     (links to the same host, comes from the site's own Oracle sender, or names the employer);
 *   - never a password reset, never a code a site sends at Submit (Greenhouse's): this is for the account
 *     and email checks in front of a form, and the caller only asks on those pages.
 */

import { extractOtp, messageText } from "./otp";

export interface MailMessage {
  id: string;
  /** Milliseconds since the epoch, as the mailbox received it. */
  receivedAt: number;
  from: string;
  subject: string;
  text: string;
  html: string;
}

/** A read of the candidate's Gmail (gmail.ts), as far as choosing a source needs it. */
export type GmailRead = { ok: true; email: string; messages: MailMessage[] } | { ok: false; why: string; message: string };
/** Kestrel's own code inbox (the app's api/ext/codes): forwarded mail, codes pushed through the API, the mock stand-in. */
export interface CodeInbox { live: boolean; messages: MailMessage[] }

/**
 * Where a code or link is looked for (8 Nov 2026): the candidate's Gmail, read in this browser, and Kestrel's own code
 * inbox, where an SMS or mail service, a script or an orchestrator can put it. One source's trouble is no answer while the
 * other can still bring it: a run stops for want of a mailbox only when neither is there. Gmail counts only when it is
 * the mailbox the application gives; the code inbox is the candidate's own.
 */
export function mailSources(
  gmail: GmailRead,
  own: CodeInbox,
  applying: string,
  say: { awaiting: string; mismatch: (email: string) => string; failed: (message: string) => string },
): { ok: true; messages: MailMessage[] } | { ok: false; reason: string } {
  const ownCounts = own.live || own.messages.length > 0;
  if (gmail.ok) {
    const right = !applying || gmail.email.trim().toLowerCase() === applying.trim().toLowerCase();
    if (right) return { ok: true, messages: [...gmail.messages, ...own.messages] };
    return ownCounts ? { ok: true, messages: own.messages } : { ok: false, reason: say.mismatch(gmail.email) };
  }
  if (ownCounts) return { ok: true, messages: own.messages };
  return { ok: false, reason: gmail.why === "not_connected" ? say.awaiting : say.failed(gmail.message) };
}

export interface MailContext {
  /** The host of the page asking: the application site itself. */
  host: string;
  /** When the site was asked to send the message (ms). Older messages are never used. */
  since: number;
  /** Words that name this employer or system ("Delta Dental", "oracle"): help tell its message from others. */
  names?: string[];
  /** Message ids already used on this page: never used twice. */
  used?: string[];
  /** What the page wants, if it is known: a link to follow, or a code to type. */
  want?: "link" | "code";
  /** How long after `since` a message still counts (default MAIL_WINDOW_MS). Longer for an account made on an earlier try. */
  window?: number;
}

export type Verification =
  | { kind: "link"; url: string; messageId: string }
  | { kind: "code"; code: string; messageId: string };

/** How long after the request a message still counts. Oracle's codes expire in 10 minutes; Workday's links in 24 hours. */
export const MAIL_WINDOW_MS = 30 * 60_000;
/**
 * Clocks differ: a message stamped a little before the request still counts. Kept short: Autopilot asks one
 * Oracle site after another a few seconds apart, and a minute and a half took in the code sent to the site
 * before (Goldman's code typed at CX 3, CX 3's at CX 1001, 30 Oct 2026).
 */
const SKEW_MS = 30_000;

/**
 * Oracle Recruiting Cloud mails from its tenant's own sender ("ejko.fa.sender.2@workflow.mail.us2.cloud.oracle.com"
 * for the site at ejko.fa.….oraclecloud.com): the tenant says whose page a code is for. Null for any other sender.
 */
export function oracleTenant(from: string): string | null {
  const m = /\b([a-z0-9]{3,8})\.fa\.sender[\w.+-]*@[\w.-]*oracle\.com\b/i.exec(from);
  return m ? m[1].toLowerCase() : null;
}
/** Is the Oracle site on `host` that tenant's? "ejko.fa.us2.oraclecloud.com", "fa-etgw-saasfaprod1.fa.ocs.oraclecloud.com". */
export const tenantHost = (host: string, tenant: string) => host.toLowerCase().split(".")[0].split("-").includes(tenant);

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'", nbsp: " ", "#39": "'" };
const decode = (s: string) => s.replace(/&(#x[0-9a-f]+|#\d+|\w+);/gi, (m, e: string) => {
  const k = e.toLowerCase();
  if (k.startsWith("#x")) return String.fromCodePoint(parseInt(k.slice(2), 16));
  if (k.startsWith("#")) return String.fromCodePoint(Number(k.slice(1)));
  return ENTITIES[k] ?? m;
});

/** The words of an HTML body: tags out, line breaks kept where the markup had them. */
export function htmlToText(html: string): string {
  return decode(html
    .replace(/<(script|style|head)[\s\S]*?<\/\1>/gi, " ")
    .replace(/<!--[\s\S]*?-->/g, " ")
    .replace(/<br\s*\/?>|<\/(p|div|tr|li|h\d)>/gi, "\n")
    .replace(/<[^>]+>/g, " "))
    .replace(/[ \t\f\v\r]+/g, " ")
    .replace(/\n\s*/g, "\n")
    .trim();
}

/** Every web address in a message: written out in its text, or behind a link in its markup. */
export function linksIn(m: Pick<MailMessage, "text" | "html">): string[] {
  const out = new Set<string>();
  const add = (raw: string) => {
    const u = decode(raw).trim().replace(/[).,;:'"\]>]+$/, "");
    try { const url = new URL(u); if (url.protocol === "https:" || url.protocol === "http:") out.add(url.toString()); } catch { /* not an address */ }
  };
  for (const m2 of m.html.matchAll(/href\s*=\s*["']([^"']+)["']/gi)) add(m2[1]);
  for (const src of [m.text, htmlToText(m.html)]) for (const m2 of src.matchAll(/https?:\/\/[^\s<>"']+/g)) add(m2[0]);
  return [...out];
}

const hostOf = (u: string) => { try { return new URL(u).hostname.toLowerCase(); } catch { return ""; } };

/** Words that mark a message as a verification message, in its subject or body. */
const VERIFY = /verif(y|ication)|confirm (your|the) (e-?mail|identity|account|address)|activate (your )?(candidate )?account|one[- ]time|pass ?code|security code|\bpin\b|\botp\b/i;
/** A message about something else that happens to share the words. */
const NOT_THIS = /reset (your )?password|password reset|blocked access|suspicious activity|sign-?in attempt|unsubscribe from job alerts/i;
/** Path words of a link that confirms an account or an address. */
const VERIFY_PATH = /\/(activate|activation|verify|verification|confirm|confirmation|validate)(\/|\?|$)|[?&](token|activation|verify|code)=/i;

/** A code given in so many words: "using this code: 317707", "one-time pass code : 979414", "Your PIN is 4821". */
const CODE_NEAR = /(?:code|pin|passcode|pass code|one[- ]time password|otp)\b[^0-9A-Za-z]{0,3}(?:(?:is|was|below|here|for you)\b[^0-9A-Za-z]{0,3})?([0-9]{4,8}|(?=[A-Z0-9]*[0-9])(?=[A-Z0-9]*[A-Z])[A-Z0-9]{6,8})\b/;
/** …or set on a line of its own under such words. */
const CODE_LINE = /^\s*([0-9]{4,8})\s*$/m;

/**
 * The code in a message's text: Kestrel's exact "code: 123456" first (the owner's older reader took Delta Dental's job
 * number, "Technical Product Owner - 3037", ahead of the code), then the owner's older reader (Greenhouse's 8-letter
 * codes, "ABC-123", the employer's name never a code) on the text without its web addresses (it took digits from inside
 * Workday's activation-link tokens), then a number set on a line of its own.
 */
export function readCode(text: string, hints: string[] = []): string | null {
  const near = CODE_NEAR.exec(text.replace(/\s+/g, " "));
  if (near) return near[1];
  return extractOtp(text.replace(/https?:\/\/\S+/g, " "), hints) ?? codeIn(text);
}

export function codeIn(text: string): string | null {
  const flat = text.replace(/\s+/g, " ");
  const near = CODE_NEAR.exec(flat);
  if (near) return near[1];
  if (VERIFY.test(text)) {
    const line = CODE_LINE.exec(text);
    if (line) return line[1];
  }
  return null;
}

/**
 * How surely this message comes from the site that is asking: 2 when it links back to that very host,
 * 1 when it names the employer, 0 when nothing in it says.
 */
function belongs(m: MailMessage, ctx: MailContext, links: string[]): 0 | 1 | 2 {
  const host = ctx.host.toLowerCase();
  if (links.some((l) => hostOf(l) === host)) return 2;
  const tenant = oracleTenant(m.from);
  if (tenant && tenantHost(host, tenant)) return 2;
  const words = `${m.from} ${m.subject} ${m.text.slice(0, 4000)}`.toLowerCase();
  return (ctx.names ?? []).some((n) => n.trim().length >= 3 && words.includes(n.trim().toLowerCase())) ? 1 : 0;
}

function inWindow(m: MailMessage, ctx: MailContext): boolean {
  return m.receivedAt >= ctx.since - SKEW_MS && m.receivedAt <= ctx.since + (ctx.window ?? MAIL_WINDOW_MS);
}

/** What one message offers this page, if anything, and how surely it is this site's (see `belongs`). */
export function readMessage(m: MailMessage, ctx: MailContext): { v: Verification; belongsHere: 0 | 1 | 2 } | null {
  if ((ctx.used ?? []).includes(m.id) || !inWindow(m, ctx)) return null;
  // Another Oracle site's code is never this one's, however alone it is.
  const tenant = oracleTenant(m.from);
  if (tenant && /oraclecloud\.com$/i.test(ctx.host) && !tenantHost(ctx.host, tenant)) return null;
  const text = m.text || htmlToText(m.html);
  const head = `${m.subject}\n${text}`;
  if (NOT_THIS.test(m.subject)) return null;
  if (!VERIFY.test(head)) return null;
  const links = linksIn({ text, html: m.html });
  const here = belongs(m, { ...ctx }, links);
  if (ctx.want !== "code") {
    // A link is only ever one to the page's own site: never anywhere else.
    const link = links.find((l) => hostOf(l) === ctx.host.toLowerCase() && VERIFY_PATH.test(new URL(l).pathname + new URL(l).search));
    if (link) return { v: { kind: "link", url: link, messageId: m.id }, belongsHere: 2 };
  }
  if (ctx.want !== "link") {
    const code = readCode(`${messageText(m)}\n${m.subject}`, ctx.names ?? []);
    if (code) return { v: { kind: "code", code, messageId: m.id }, belongsHere: here };
  }
  return null;
}

/**
 * The verification this page is waiting for, from the messages that arrived since it asked: the newest
 * of those that link back to this site; failing that, the newest that names the employer; failing that,
 * the only one there is. Two unplaced candidates are one too many to guess between: nothing is returned.
 */
export function findVerification(messages: MailMessage[], ctx: MailContext): Verification | null {
  const hits = messages
    .map((m) => ({ m, r: readMessage(m, ctx) }))
    .filter((x): x is { m: MailMessage; r: { v: Verification; belongsHere: 0 | 1 | 2 } } => !!x.r)
    .sort((a, b) => b.r.belongsHere - a.r.belongsHere || b.m.receivedAt - a.m.receivedAt);
  // A code is taken only from a message that is this site's or names its employer: never a lone message that
  // says neither (the owner's rule: a code from another application must never be used).
  return hits.length && hits[0].r.belongsHere > 0 ? hits[0].r.v : null;
}

/**
 * For "Check Gmail" in the popup: what Kestrel would take from a verification message already in the
 * mailbox, had the site that sent it been the page asking at the time. A code is shown with all but its
 * last two characters hidden.
 */
export function describe(m: MailMessage): { kind: "link"; host: string } | { kind: "code"; hint: string } | null {
  const host = linksIn({ text: m.text || htmlToText(m.html), html: m.html }).map((l) => new URL(l)).find((u) => VERIFY_PATH.test(u.pathname + u.search))?.hostname
    ?? linksIn({ text: m.text || htmlToText(m.html), html: m.html }).map(hostOf)[0] ?? "";
  const r = readMessage(m, { host, since: m.receivedAt });
  if (!r) return null;
  return r.v.kind === "link" ? { kind: "link", host: new URL(r.v.url).hostname } : { kind: "code", hint: `${"•".repeat(Math.max(0, r.v.code.length - 2))}${r.v.code.slice(-2)}` };
}

/**
 * Workday's activation link carries the application it was made for (`?redirect=/en-US/<site>/job/…/apply/…`), and
 * after the account is confirmed the site goes on there. An email from an earlier run on the same site (a day's
 * mail is looked through) would lead to that run's job: on an application page, the link is pointed at the
 * application on screen instead. Only the path changes, on this same site; any other link is left as it is.
 */
export function aimLink(url: string, here: string): string {
  try {
    const u = new URL(url), h = new URL(here);
    if (u.origin !== h.origin || !u.searchParams.has("redirect") || !/\/job\/.+\/apply(\/|$)/.test(h.pathname)) return url;
    u.searchParams.set("redirect", `${h.pathname}${h.search}`);
    return u.toString();
  } catch { return url; }
}

/** Is `url` one the page on `host` may be sent to? The same site, and an address that confirms something. */
export function safeVerificationLink(url: string, host: string): boolean {
  try {
    const u = new URL(url);
    return u.protocol === "https:" || (u.protocol === "http:" && /^(localhost|127\.0\.0\.1)$/.test(u.hostname))
      ? u.hostname.toLowerCase() === host.toLowerCase() && VERIFY_PATH.test(u.pathname + u.search)
      : false;
  } catch { return false; }
}
