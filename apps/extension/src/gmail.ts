import { describe, type MailMessage } from "./engine/mail";
import { OTP_SEARCH_QUERY, OTP_WINDOW_MS } from "./engine/otp";

/**
 * The candidate's Gmail, read-only, for one purpose: the link or code an employer's site emails to
 * confirm their address (engine/mail.ts decides what may be used). Runs in the service worker only.
 *
 * Access is the candidate's to give and take back: they connect it from the toolbar popup, Google asks
 * them, and the token Google returns lives in this browser's session storage (gone when the browser
 * closes; renewed without a prompt while they stay signed in to Google). Nothing from the mailbox is
 * sent to Kestrel's servers or kept: messages are read, the one code or link is handed to the page that
 * asked, and the rest is dropped.
 *
 * The Google client is an OAuth client ID of the "Web application" kind, with this extension's
 * redirect address (chrome.identity.getRedirectURL()) as its authorised redirect URI. It has no secret:
 * the browser gets a short-lived token directly (the implicit flow), so there is nothing to keep safe.
 */

declare const __GOOGLE_CLIENT_ID__: string;
/** e2e builds read a stand-in mailbox from the test API instead of Gmail. */
declare const __MAIL_STUB__: boolean;

export const GMAIL_SCOPE = "https://www.googleapis.com/auth/gmail.readonly";
const API = "https://gmail.googleapis.com/gmail/v1/users/me";

interface Connected { email: string; clientId: string }
interface Token { token: string; expires: number }

export interface MailStatus { connected: boolean; email?: string; clientId: string; redirectUri: string }

async function stored(): Promise<Connected | null> {
  const { gmail } = await chrome.storage.local.get("gmail");
  return (gmail as Connected | undefined) ?? null;
}
async function clientId(): Promise<string> {
  const { gmailClientId } = await chrome.storage.local.get("gmailClientId");
  return (gmailClientId as string | undefined) || __GOOGLE_CLIENT_ID__ || "";
}

export async function status(): Promise<MailStatus> {
  const c = await stored();
  return { connected: !!c, email: c?.email, clientId: __MAIL_STUB__ ? "stub" : await clientId(), redirectUri: chrome.identity?.getRedirectURL?.() ?? "" };
}

export async function setClientId(id: string): Promise<MailStatus> {
  const clean = id.trim();
  if (clean && !/^[\w-]+\.apps\.googleusercontent\.com$/.test(clean)) throw new Error("That does not look like a Google OAuth client ID (it ends in .apps.googleusercontent.com).");
  await chrome.storage.local.set({ gmailClientId: clean });
  return status();
}

/** Asks Google for a token. Interactive: shows Google's own window. Otherwise: only if no prompt is needed. */
async function authorize(id: string, interactive: boolean, hint?: string): Promise<Token> {
  const redirect = chrome.identity.getRedirectURL();
  const url = new URL("https://accounts.google.com/o/oauth2/v2/auth");
  url.search = new URLSearchParams({
    client_id: id, redirect_uri: redirect, response_type: "token", scope: GMAIL_SCOPE, include_granted_scopes: "true",
    ...(hint ? { login_hint: hint } : {}),
    ...(interactive ? { prompt: "consent select_account" } : { prompt: "none" }),
  }).toString();
  const back = await chrome.identity.launchWebAuthFlow({ url: url.toString(), interactive });
  if (!back) throw new Error("Google did not answer");
  const p = new URLSearchParams(new URL(back).hash.slice(1));
  if (p.get("error")) throw new Error(`Google said: ${p.get("error")}`);
  const token = p.get("access_token");
  if (!token || !(p.get("scope") ?? GMAIL_SCOPE).includes("gmail.readonly")) throw new Error("Google did not give read access to Gmail");
  const t = { token, expires: Date.now() + (Number(p.get("expires_in")) || 3600) * 1000 - 60_000 };
  await chrome.storage.session.set({ gmailToken: t });
  return t;
}

async function token(): Promise<string | null> {
  const c = await stored();
  if (!c) return null;
  const { gmailToken } = await chrome.storage.session.get("gmailToken");
  const t = gmailToken as Token | undefined;
  if (t && t.expires > Date.now()) return t.token;
  try { return (await authorize(c.clientId, false, c.email)).token; } catch { return null; }
}

/**
 * Gmail limits how fast one account's mail may be read (a moving average of quota units per second) and answers
 * 403 "rateLimitExceeded" / "userRateLimitExceeded", or 429, when it is read faster. So requests are spaced out,
 * a "slow down" is waited out and tried again, and any other refusal says Google's own reason.
 */
const timing = { paceMs: 160, backoffMs: 1000, tries: 5 };
/** For tests: no waiting. */
export const setTiming = (t: Partial<typeof timing>) => Object.assign(timing, t);
let lastCall = 0;
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
const RATE_REASONS = /rateLimitExceeded|userRateLimitExceeded|quotaExceeded|backendError|RESOURCE_EXHAUSTED/i;

export class GmailError extends Error {
  constructor(message: string, public status: number, public reason: string) { super(message); }
}

async function gmail<T>(tok: string, path: string): Promise<T> {
  let renewed = false;
  for (let attempt = 1; ; attempt++) {
    const wait = lastCall + timing.paceMs - Date.now();
    if (wait > 0) await sleep(wait);
    lastCall = Date.now();
    const res = await fetch(`${API}${path}`, { headers: { authorization: `Bearer ${tok}` }, signal: AbortSignal.timeout(15_000) });
    if (res.ok) return (await res.json()) as T;
    if (res.status === 401) {
      await chrome.storage.session.remove("gmailToken");
      // Once, a fresh token without a prompt (Google renews it while the candidate stays signed in), then the same request again.
      const fresh = renewed ? null : await token();
      if (fresh) { renewed = true; tok = fresh; continue; }
      throw new GmailError("Gmail access has expired. Reconnect Gmail from the Kestrel toolbar button.", 401, "expired");
    }
    const body = (await res.json().catch(() => null)) as { error?: { message?: string; status?: string; errors?: Array<{ reason?: string; message?: string }> } } | null;
    const reason = body?.error?.errors?.[0]?.reason || body?.error?.status || "";
    const said = body?.error?.message || body?.error?.errors?.[0]?.message || "";
    const slowDown = res.status === 429 || res.status >= 500 || (res.status === 403 && RATE_REASONS.test(`${reason} ${said}`));
    if (slowDown && attempt < timing.tries) {
      const after = Number(res.headers.get("retry-after"));
      await sleep(after > 0 ? after * 1000 : timing.backoffMs * 2 ** (attempt - 1) + Math.random() * 250);
      continue;
    }
    if (slowDown) throw new GmailError("Gmail asked Kestrel to slow down and kept refusing. Kestrel carries on from where it stopped at its next look (every 30 minutes), or when you press Look now.", res.status, reason || "rateLimitExceeded");
    throw new GmailError(`Gmail refused (${res.status}${reason ? ` ${reason}` : ""})${said ? `: ${said}` : ""}`, res.status, reason);
  }
}

/** Connects the candidate's Gmail: Google's window, their choice of account, their consent. */
export async function connect(hint?: string): Promise<MailStatus> {
  if (__MAIL_STUB__) { await chrome.storage.local.set({ gmail: { email: hint ?? "", clientId: "stub" } satisfies Connected }); return status(); }
  const id = await clientId();
  if (!id) throw new Error("Add the Google OAuth client ID first (Kestrel's README, “Reading verification emails”).");
  const t = await authorize(id, true, hint);
  const me = await gmail<{ emailAddress: string }>(t.token, "/profile");
  await chrome.storage.local.set({ gmail: { email: me.emailAddress, clientId: id } satisfies Connected });
  return status();
}

export async function disconnect(): Promise<MailStatus> {
  const { gmailToken } = await chrome.storage.session.get("gmailToken");
  const t = gmailToken as Token | undefined;
  // Tell Google too, so the access is gone and not just forgotten here.
  if (t && !__MAIL_STUB__) await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(t.token)}`, { method: "POST" }).catch(() => {});
  await chrome.storage.session.remove("gmailToken");
  await chrome.storage.local.remove("gmail");
  return status();
}

// ---- messages ---------------------------------------------------------------------------------------

interface Part { mimeType?: string; body?: { data?: string }; parts?: Part[]; headers?: Array<{ name: string; value: string }> }
interface GmailMessage { id: string; internalDate: string; payload: Part }

const b64 = (data: string) => {
  const bin = atob(data.replace(/-/g, "+").replace(/_/g, "/"));
  return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
};
function bodies(p: Part, out: { text: string; html: string }) {
  if (p.body?.data && p.mimeType === "text/plain") out.text += b64(p.body.data);
  if (p.body?.data && p.mimeType === "text/html") out.html += b64(p.body.data);
  for (const c of p.parts ?? []) bodies(c, out);
  return out;
}
export function toMailMessage(g: GmailMessage): MailMessage {
  const h = (n: string) => g.payload.headers?.find((x) => x.name.toLowerCase() === n)?.value ?? "";
  const { text, html } = bodies(g.payload, { text: "", html: "" });
  return { id: g.id, receivedAt: Number(g.internalDate), from: h("from"), subject: h("subject"), text, html };
}

/** Already read this session: a message is fetched once, however often the page asks. */
const seen = new Map<string, MailMessage>();

export type MailRead = { ok: true; email: string; messages: MailMessage[] } | { ok: false; why: "not_connected" | "expired" | "error"; message: string };

export interface MailCheck { email: string; found: Array<{ from: string; subject: string; date: number; what: string }> }

/**
 * "Check Gmail": proves the whole path on the candidate's own mailbox (Google's token, the Gmail API,
 * the reader) without acting on anything. Looks at the last year's verification-looking messages and
 * says what would have been taken from each.
 */
export async function check(): Promise<MailCheck> {
  const c = await stored();
  if (!c) throw new Error("Gmail is not connected");
  const tok = await token();
  if (!tok) throw new Error("Gmail access has expired. Reconnect Gmail.");
  const q = "newer_than:365d -in:sent subject:(verify OR verification OR confirm OR identity OR code)";
  const list = await gmail<{ messages?: Array<{ id: string }> }>(tok, `/messages?maxResults=12&q=${encodeURIComponent(q)}`);
  const found: MailCheck["found"] = [];
  for (const { id } of list.messages ?? []) {
    const m = seen.get(id) ?? toMailMessage(await gmail<GmailMessage>(tok, `/messages/${id}?format=full`));
    seen.set(id, m);
    const d = describe(m);
    found.push({ from: m.from.replace(/<[^>]*>/, "").trim() || m.from, subject: m.subject, date: m.receivedAt, what: !d ? "nothing Kestrel would use" : d.kind === "link" ? `a link to ${d.host}` : `the code ${d.hint}` });
  }
  return { email: c.email, found };
}

/**
 * The ids of messages matching a Gmail search, received since `since` (ms), newest first, at most `max`: for
 * reading employers' replies (outcomes.ts), which then opens them a few at a time with `readMessage`.
 */
export type IdList = { ok: true; email: string; ids: string[] } | { ok: false; why: "not_connected" | "expired" | "error"; message: string };
export async function listIds(q: string, since: number, max = 100, apiBase?: string, apiToken?: string): Promise<IdList> {
  const c = await stored();
  if (!c) return { ok: false, why: "not_connected", message: "Gmail is not connected" };
  if (__MAIL_STUB__) {
    const res = await fetch(`${apiBase}/api/test/mail?since=${since}`, { headers: { authorization: `Bearer ${apiToken}` } });
    const msgs = (await res.json()) as MailMessage[];
    for (const m of msgs) seen.set(m.id, m);
    return { ok: true, email: c.email, ids: msgs.sort((a, b) => b.receivedAt - a.receivedAt).map((m) => m.id) };
  }
  const tok = await token();
  if (!tok) return { ok: false, why: "expired", message: "Gmail access has expired. Reconnect Gmail from the Kestrel toolbar button." };
  try {
    const ids: string[] = [];
    let page = "";
    do {
      const list = await gmail<{ messages?: Array<{ id: string }>; nextPageToken?: string }>(tok, `/messages?maxResults=${Math.min(100, max - ids.length)}&q=${encodeURIComponent(`after:${Math.floor(since / 1000)} ${q}`)}${page ? `&pageToken=${page}` : ""}`);
      ids.push(...(list.messages ?? []).map((m) => m.id));
      page = list.nextPageToken ?? "";
    } while (page && ids.length < max);
    return { ok: true, email: c.email, ids };
  } catch (e) {
    return { ok: false, why: e instanceof GmailError && e.status === 401 ? "expired" : "error", message: e instanceof Error ? e.message : String(e) };
  }
}

/** One message, opened once per session. Throws GmailError (with Google's reason) when Gmail refuses. */
export async function readMessage(id: string): Promise<MailMessage> {
  const hit = seen.get(id);
  if (hit) return hit;
  const tok = await token();
  if (!tok) throw new GmailError("Gmail access has expired. Reconnect Gmail from the Kestrel toolbar button.", 401, "expired");
  const m = toMailMessage(await gmail<GmailMessage>(tok, `/messages/${id}?format=full`));
  seen.set(id, m);
  return m;
}

/** Messages received since `since` (ms), newest first, at most 15. */
/**
 * Messages since `since`. `lookBack`: a day's mail, not a few minutes', so the search keeps to subjects a
 * verification message has, or the fifteen newest would be all there is room for.
 */
export async function recent(since: number, apiBase?: string, apiToken?: string, lookBack = false): Promise<MailRead> {
  const c = await stored();
  if (!c) return { ok: false, why: "not_connected", message: "Gmail is not connected" };
  if (__MAIL_STUB__) {
    const res = await fetch(`${apiBase}/api/test/mail?since=${since}`, { headers: { authorization: `Bearer ${apiToken}` } });
    return { ok: true, email: c.email, messages: (await res.json()) as MailMessage[] };
  }
  const tok = await token();
  if (!tok) return { ok: false, why: "expired", message: "Gmail access has expired. Reconnect Gmail from the Kestrel toolbar button." };
  try {
    const after = Math.floor((since - 120_000) / 1000);
    const q = `after:${after} -in:sent -in:drafts${lookBack ? " subject:(verify OR verification OR confirm OR activate OR activation OR code OR account)" : ""}`;
    const list = await gmail<{ messages?: Array<{ id: string }> }>(tok, `/messages?maxResults=${lookBack ? 25 : 15}&q=${encodeURIComponent(q)}`);
    const out: MailMessage[] = [];
    for (const { id } of list.messages ?? []) {
      let m = seen.get(id);
      if (!m) { m = toMailMessage(await gmail<GmailMessage>(tok, `/messages/${id}?format=full`)); seen.set(id, m); }
      out.push(m);
    }
    return { ok: true, email: c.email, messages: out.sort((a, b) => b.receivedAt - a.receivedAt) };
  } catch (e) {
    return { ok: false, why: "error", message: e instanceof Error ? e.message : String(e) };
  }
}

/**
 * The candidates for an emailed one-time code: Gmail's own search for code emails (the query of the owner's older
 * extension, engine/otp.ts), the 25 newest of the last day. Each message is opened once per session.
 */
export async function otpMessages(apiBase?: string, apiToken?: string): Promise<MailRead> {
  const c = await stored();
  if (!c) return { ok: false, why: "not_connected", message: "Gmail is not connected" };
  if (__MAIL_STUB__) {
    const res = await fetch(`${apiBase}/api/test/mail?since=${Date.now() - OTP_WINDOW_MS}`, { headers: { authorization: `Bearer ${apiToken}` } });
    return { ok: true, email: c.email, messages: ((await res.json()) as MailMessage[]).sort((a, b) => b.receivedAt - a.receivedAt) };
  }
  const tok = await token();
  if (!tok) return { ok: false, why: "expired", message: "Gmail access has expired. Reconnect Gmail from the Kestrel toolbar button." };
  try {
    const list = await gmail<{ messages?: Array<{ id: string }> }>(tok, `/messages?maxResults=25&q=${encodeURIComponent(OTP_SEARCH_QUERY)}`);
    const out: MailMessage[] = [];
    for (const { id } of list.messages ?? []) {
      let m = seen.get(id);
      if (!m) { m = toMailMessage(await gmail<GmailMessage>(tok, `/messages/${id}?format=full`)); seen.set(id, m); }
      out.push(m);
    }
    return { ok: true, email: c.email, messages: out.sort((a, b) => b.receivedAt - a.receivedAt) };
  } catch (e) {
    return { ok: false, why: e instanceof GmailError && e.status === 401 ? "expired" : "error", message: e instanceof Error ? e.message : String(e) };
  }
}
