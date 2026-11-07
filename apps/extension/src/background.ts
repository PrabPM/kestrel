import type { AgentStepResponse, Bootstrap, DraftResponse } from "@kestrel/shared";
import { ATS, detectAts } from "./engine/ats";
import { AWAITING, isCandidatePage } from "./engine/account";
import { findVerification, linksIn, oracleTenant, readCode, tenantHost } from "./engine/mail";
import { pickOtp } from "./engine/otp";
import * as mail from "./gmail";
import { OUTCOME_QUERY, verdicts } from "./outcomes";
import type { AppRef } from "@kestrel/shared";
import type { MailMessage } from "./engine/mail";
import type { AccountStatus, AutopilotJob, AutopilotResult, AutopilotStatus, MailFind, OtpResult, OutcomeState, Request, Response, Status } from "./messages";

/**
 * Service worker: the only part of the extension that talks to the Kestrel API.
 * It is stateless by design (MV3 workers are killed after ~30s idle) — auth lives
 * in chrome.storage.local and the profile cache in chrome.storage.session.
 */

declare const __DEFAULT_APP_ORIGIN__: string;

interface Auth { token: string; apiBase: string; email?: string }
const CACHE_TTL = 60_000;

async function getAuth(): Promise<Auth | null> {
  const { auth } = await chrome.storage.local.get("auth");
  return (auth as Auth | undefined) ?? null;
}

class ApiError extends Error {
  constructor(message: string, public status?: number) { super(message); }
}

async function api<T>(auth: Auth, path: string, init: RequestInit = {}): Promise<T> {
  let res: globalThis.Response;
  try {
    res = await fetch(`${auth.apiBase}${path}`, {
      ...init,
      headers: { authorization: `Bearer ${auth.token}`, "content-type": "application/json", ...(init.headers || {}) },
      // Stay under the worker's 30s fetch limit so we fail with a message instead of being killed.
      signal: AbortSignal.timeout(25_000),
    });
  } catch (e) {
    throw new ApiError(e instanceof Error && e.name === "TimeoutError" ? "Kestrel took too long to respond" : "Cannot reach Kestrel — is the app running?");
  }
  if (res.status === 401) {
    await chrome.storage.local.remove("auth");
    await chrome.storage.session.remove("bootstrap");
    throw new ApiError("Your Kestrel session expired — reconnect the extension", 401);
  }
  const body = await res.json().catch(() => ({}));
  if (!res.ok) throw new ApiError((body as { error?: string }).error || `Request failed (${res.status})`, res.status);
  return body as T;
}

async function bootstrap(auth: Auth, force = false): Promise<Bootstrap> {
  if (!force) {
    const { bootstrap: cached } = await chrome.storage.session.get("bootstrap");
    const c = cached as { at: number; data: Bootstrap } | undefined;
    if (c && Date.now() - c.at < CACHE_TTL) return c.data;
  }
  const data = await api<Bootstrap>(auth, "/api/ext/bootstrap");
  await chrome.storage.session.set({ bootstrap: { at: Date.now(), data } });
  return data;
}

// ---- Autopilot: one application at a time, in a background tab of the user's own browser ----------

interface Ap { running: boolean; note: string; done: number; current?: AutopilotJob & { tabId: number; startedAt: number; helloAt?: number; pressedAt?: number } }
const WATCHDOG = "kestrel-autopilot-watchdog";
/**
 * How long an application may go without a word from its tab. Room for an account to be made and its
 * verification email to arrive. A tab that is still working (asking the agent, filling the next step)
 * resets it, up to RUN_HARD_LIMIT_MS for the whole application.
 */
const RUN_LIMIT_MS = 8 * 60_000;
const RUN_HARD_LIMIT_MS = 25 * 60_000;
/**
 * How long a tab may stay silent after it is opened. Kestrel's script speaks up as soon as a page it
 * runs on has loaded; a tab that says nothing has not loaded, or has been sent on to a site outside
 * the extension's list (an employer's own careers pages). Waiting out the full run limit there helps nobody.
 */
const HELLO_LIMIT_MS = 75_000;

async function getAp(): Promise<Ap> {
  const { autopilot } = await chrome.storage.session.get("autopilot");
  return (autopilot as Ap | undefined) ?? { running: false, note: "", done: 0 };
}
async function setAp(ap: Ap): Promise<AutopilotStatus> {
  await chrome.storage.session.set({ autopilot: ap });
  const status: AutopilotStatus = { running: ap.running, note: ap.note };
  // Tell any open Kestrel tabs so the Autopilot page can follow along.
  const auth = await getAuth();
  if (auth) {
    const tabs = await chrome.tabs.query({ url: `${auth.apiBase}/*` }).catch(() => []);
    for (const t of tabs) if (t.id != null) chrome.tabs.sendMessage(t.id, { type: "kestrel:autopilot", ...status }).catch(() => {});
  }
  return status;
}

async function apNext(): Promise<void> {
  const ap = await getAp();
  const auth = await getAuth();
  if (!ap.running || ap.current || !auth) return;
  let next: { run: AutopilotJob["run"] | null; reason?: string; settings: AutopilotJob["settings"] };
  try {
    next = await api(auth, "/api/ext/autopilot/next", { method: "POST" });
  } catch (e) {
    await setAp({ ...ap, running: false, note: e instanceof Error ? e.message : "Could not reach Kestrel" });
    return;
  }
  if (!next.run) {
    await setAp({ ...ap, running: false, note: ap.done ? `Finished — ${ap.done} application${ap.done === 1 ? "" : "s"} handled. ${next.reason ?? ""}`.trim() : next.reason ?? "Nothing to do" });
    await chrome.alarms.clear(WATCHDOG);
    return;
  }
  const tab = await chrome.tabs.create({ url: next.run.url, active: false });
  await setAp({ ...ap, note: `Applying: ${next.run.title} · ${next.run.company}`, current: { run: next.run, settings: next.settings, tabId: tab.id!, startedAt: Date.now() } });
  await chrome.alarms.create(WATCHDOG, { periodInMinutes: 0.5 });
}

async function apFinish(result: AutopilotResult, closeTab: boolean): Promise<void> {
  const ap = await getAp();
  const auth = await getAuth();
  const cur = ap.current;
  if (!cur) return;
  result = { ...result, pressedAt: result.pressedAt ?? cur.pressedAt };
  if (auth) await api(auth, `/api/ext/autopilot/${cur.run.id}`, { method: "POST", body: JSON.stringify(result) }).catch(() => {});
  // Finished applications are closed; anything waiting on the candidate stays open, already filled.
  if (closeTab) setTimeout(() => chrome.tabs.remove(cur.tabId).catch(() => {}), 1200);
  await setAp({ ...ap, current: undefined, done: ap.done + 1, note: `${result.state === "submitted" ? "Submitted" : result.state === "ready" ? "Filled, waiting for you" : result.state === "needs_you" ? "Needs you" : "Could not complete"}: ${cur.run.title}` });
  // A short, uneven pause between applications: this is one person's browser, not a crawler.
  setTimeout(() => void apNext(), 2500 + Math.random() * 2500);
}

// ---- scheduled runs: once a day at the candidate's chosen time (Autopilot → Schedule) ---------------
// The browser has to be open: Autopilot runs in it. Every few minutes the server is asked whether today's
// run is due; it decides (once a day, at or after the set time), queues the best new matches, and says go.
const SCHEDULE = "kestrel-schedule";
const pad = (n: number) => String(n).padStart(2, "0");
async function checkSchedule(): Promise<void> {
  const auth = await getAuth();
  const ap = await getAp();
  if (!auth || ap.running) return;
  const d = new Date();
  const today = `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
  const now = `${pad(d.getHours())}:${pad(d.getMinutes())}`;
  const r = await api<{ due: boolean; queued: number }>(auth, "/api/ext/autopilot/scheduled", { method: "POST", body: JSON.stringify({ today, now }) }).catch(() => null);
  if (!r?.due) return;
  await setAp({ running: true, note: `Scheduled run: ${r.queued} new match${r.queued === 1 ? "" : "es"} queued`, done: 0 });
  void apNext();
}
const ensureSchedule = () => chrome.alarms.get(SCHEDULE).then((a) => { if (!a) void chrome.alarms.create(SCHEDULE, { periodInMinutes: 5, delayInMinutes: 1 }); }).catch(() => {});
chrome.runtime.onStartup.addListener(() => void ensureSchedule());
void ensureSchedule();
chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === SCHEDULE) void checkSchedule(); });

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== WATCHDOG) return;
  const ap = await getAp();
  if (!ap.running) return void chrome.alarms.clear(WATCHDOG);
  if (!ap.current) return void apNext(); // the worker was restarted between applications
  if (!ap.current.helloAt && Date.now() - ap.current.startedAt > HELLO_LIMIT_MS) {
    return void apFinish({ state: "failed", stop: "no_form", reason: "The application page did not load, or it sits on a site Kestrel does not run on yet. The tab is open if you want to apply there yourself.", url: ap.current.run.url }, false);
  }
  const { apActive } = await chrome.storage.session.get("apActive");
  const active = (apActive as { tabId: number; at: number } | undefined)?.tabId === ap.current.tabId ? (apActive as { at: number }).at : 0;
  const quietFor = Date.now() - Math.max(ap.current.startedAt, ap.current.helloAt ?? 0, active);
  const runFor = Date.now() - ap.current.startedAt;
  if (quietFor > RUN_LIMIT_MS || runFor > RUN_HARD_LIMIT_MS) {
    const reason = quietFor > RUN_LIMIT_MS ? "Timed out: the application page stopped responding" : `Stopped after ${Math.round(RUN_HARD_LIMIT_MS / 60_000)} minutes on one application`;
    await apFinish(ap.current.pressedAt ? pressedThenSilent(ap.current.run.url, "the page never confirmed it") : { state: "failed", reason, url: ap.current.run.url }, false);
  }
});

/**
 * Chrome does not draw a background tab, and some lists (BambooHR's) only open on a drawn page. Autopilot's
 * own tab may ask to be shown while it retries those, and then the tab the candidate was on is given back.
 * Only the tab of the run in progress may ask.
 */
let gaveBack: { windowId: number; tabId: number } | null = null;
async function bringForward(on: boolean, sender?: chrome.runtime.MessageSender): Promise<boolean> {
  const ap = await getAp();
  const tab = sender?.tab;
  if (!ap.running || !tab?.id || ap.current?.tabId !== tab.id) return false;
  if (on) {
    const [was] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
    gaveBack = was?.id != null && was.id !== tab.id ? { windowId: tab.windowId, tabId: was.id } : null;
    await chrome.tabs.update(tab.id, { active: true });
    return true;
  }
  const back = gaveBack;
  gaveBack = null;
  const [now] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
  // Give the window back only if nobody has moved on from Autopilot's tab in the meantime.
  if (back && now?.id === tab.id) await chrome.tabs.update(back.tabId, { active: true }).catch(() => {});
  return true;
}

/**
 * A tab has spoken, so it is still at work. Kept apart from the Autopilot state (the watchdog matches it to
 * the current tab), so it can never write back a run that has just finished. Written at most every few seconds.
 */
let notedAt = 0;
async function noteActivity(sender?: chrome.runtime.MessageSender): Promise<void> {
  const tabId = sender?.tab?.id;
  if (tabId == null || Date.now() - notedAt < 5_000) return;
  notedAt = Date.now();
  await chrome.storage.session.set({ apActive: { tabId, at: notedAt } }).catch(() => {});
}

/**
 * Submit was pressed and the tab then went away or went quiet. The application may well have been
 * sent, so this is never reported as a failure (which invites trying again): the candidate checks.
 */
const pressedThenSilent = (url: string, what: string): AutopilotResult => ({ state: "needs_you", stop: "no_confirmation", url, reason: `Submit was pressed, but ${what}. Look for the employer's confirmation email before applying again.` });

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const ap = await getAp();
  if (ap.current?.tabId === tabId) await apFinish(ap.current.pressedAt ? pressedThenSilent(ap.current.run.url, "the tab was closed before the site confirmed it") : { state: "failed", reason: "The tab was closed before the application finished", url: ap.current.run.url }, false);
});

// ---- the job-site password ---------------------------------------------------------------------------
// Kept in this browser's extension storage and nowhere else: it is never sent to Kestrel's servers, and
// it is handed only to Kestrel's own script on an applicant system's page, for that page's sign-in form.

interface Secret { password: string; sites: Record<string, number> }
async function getSecret(): Promise<Secret | null> {
  const { account } = await chrome.storage.local.get("account");
  return (account as Secret | undefined) ?? null;
}
const accountStatus = (s: Secret | null): AccountStatus => ({ saved: !!s?.password, sites: Object.keys(s?.sites ?? {}).length });
/**
 * Is this message from our own content script, on a page candidates apply through on one of the
 * applicant systems? Not every page on those hosts is: some serve the employers' own staff too.
 */
async function onApplicantSystem(sender?: chrome.runtime.MessageSender): Promise<string | null> {
  if (!sender?.tab || sender.id !== chrome.runtime.id) return null;
  try {
    const url = new URL(sender.url ?? sender.tab.url ?? "");
    const host = url.hostname.toLowerCase();
    // The practice employer, served by the Kestrel app itself, has a sign-in page too.
    const app = new URL((await getAuth())?.apiBase ?? __DEFAULT_APP_ORIGIN__);
    if (host === app.hostname && url.port === app.port) return isCandidatePage("generic", url, "", true) ? host : null;
    const ats = detectAts(url);
    const known = ATS.some((a) => a.id === ats.id && a.tier !== "blocked");
    return known && isCandidatePage(ats.id, url) ? host : null;
  } catch { return null; }
}

// ---- verification emails -------------------------------------------------------------------------------
// The link or code an employer's site sends to confirm the candidate's address, read from their own Gmail
// when they have connected it. Asked for only by Kestrel's script on an applicant system's candidate page;
// a link is only ever one to that same site (engine/mail.ts).

async function findMail(req: Extract<Request, { type: "mail:find" }>, sender?: chrome.runtime.MessageSender): Promise<MailFind> {
  const host = await onApplicantSystem(sender);
  if (!host) return { status: "off", reason: AWAITING };
  const auth = await getAuth();
  let read = await mail.recent(req.since, auth?.apiBase, auth?.token, (req.window ?? 0) > 3_600_000);
  // No Gmail: mail the candidate forwards to their Kestrel address carries the code or link instead.
  if (!read.ok && read.why === "not_connected" && auth) {
    const fw = await api<{ forwarding: boolean; email: string; messages: MailMessage[] }>(auth, `/api/ext/mail/recent?since=${req.since}`).catch(() => null);
    if (fw?.forwarding) read = { ok: true, email: fw.email, messages: fw.messages };
  }
  if (!read.ok) return { status: "off", reason: read.why === "not_connected" ? AWAITING : `${read.message} Until then, open the email yourself, then press Try again.` };
  // The mailbox must be the one the application gives: anyone else's mail is no answer for this page.
  const boot = auth ? await bootstrap(auth).catch(() => null) : null;
  const applying = boot ? (boot.profile.account.email || boot.profile.basics.email).trim().toLowerCase() : "";
  if (applying && read.email.trim().toLowerCase() !== applying) {
    return { status: "off", reason: `Kestrel is connected to ${read.email}, but this application uses ${applying}. Connect that Gmail from the Kestrel toolbar button, or confirm the email yourself, then press Try again.` };
  }
  // A message one tab has used is used: Autopilot's tabs follow each other a few seconds apart, and a code
  // taken at one site was offered again at the next (Oracle, 30 Oct 2026).
  const v = findVerification(read.messages, { host, since: req.since, used: [...req.used, ...(await taken()).map((t) => t.id)], names: req.names, want: req.want, window: req.window });
  if (v) await take(v.messageId);
  return v ? { status: "found", v } : { status: "waiting" };
}

/** Messages any tab has used, for a code or a link: never used again, at any site (Oracle, 30 Oct 2026). */
async function taken(): Promise<Array<{ id: string; at: number }>> {
  const { mailTaken = [] } = (await chrome.storage.session.get("mailTaken").catch(() => ({}))) as { mailTaken?: Array<{ id: string; at: number }> };
  return mailTaken.filter((t) => Date.now() - t.at < 48 * 3600_000);
}
async function take(id: string): Promise<void> {
  await chrome.storage.session.set({ mailTaken: [...(await taken()), { id, at: Date.now() }].slice(-200) }).catch(() => {});
}

/**
 * getEmailOtp: the code this application's site has just emailed, by the rules of the owner's older extension
 * (engine/otp.ts: the employer must be named, only messages since the request, an hour's lifetime, each message
 * once), on top of Kestrel's own: only for an applicant-system page, only from the mailbox the application uses,
 * and never another Oracle site's code.
 */
async function getEmailOtp(req: Extract<Request, { type: "otp:get" }>, sender?: chrome.runtime.MessageSender): Promise<OtpResult> {
  const host = await onApplicantSystem(sender);
  if (!host) return { otp: null, reason: AWAITING, seenMessageIds: [], off: true };
  const auth = await getAuth();
  const read = await mail.otpMessages(auth?.apiBase, auth?.token);
  if (!read.ok) return { otp: null, reason: read.why === "not_connected" ? AWAITING : `${read.message} Until then, open the email yourself and type the code.`, seenMessageIds: [], off: true };
  const boot = auth ? await bootstrap(auth).catch(() => null) : null;
  const applying = boot ? (boot.profile.account.email || boot.profile.basics.email).trim().toLowerCase() : "";
  if (applying && read.email.trim().toLowerCase() !== applying) {
    return { otp: null, reason: `Kestrel is connected to ${read.email}, but this application uses ${applying}. Connect that Gmail from the Kestrel toolbar button, or type the code yourself.`, seenMessageIds: [], off: true };
  }
  // An Oracle site's own sender ("ejko.fa.sender…") names it: its tenant counts as the employer's name, and
  // another tenant's message is never this site's.
  const oracle = /oraclecloud\.com$/i.test(host);
  const messages = read.messages.filter((m) => { const t = oracleTenant(m.from); return !(oracle && t && !tenantHost(host, t)); });
  const tenant = oracle ? messages.map((m) => oracleTenant(m.from)).find((t) => !!t && tenantHost(host, t)) : undefined;
  // A message that links back to this very site is this site's, whether or not its text names the employer (Oracle's
  // "candidate self service page"): the site's own name (its first label, "acme" of acme.wd5.myworkdayjobs.com) counts
  // as the employer's, and those links are read with the sender for the company check (never for the code).
  const site = host.toLowerCase();
  const label = site.split(".")[0];
  const siteName = /^(www|boards|job-boards|jobs|careers?|apply|app|hire|recruiting)$/.test(label) ? "" : label;
  const backHere = (m: MailMessage) => linksIn({ text: m.text, html: m.html }).filter((l) => { try { return new URL(l).hostname.toLowerCase() === site; } catch { return false; } });
  // A message that links to another site of the same applicant system (another Oracle or Workday tenant) and never to
  // this one is that site's: page-made names are weak ("Product Manager I - 1943" matches any Oracle email for that title).
  const family = site.split(".").slice(-2).join(".");
  const elsewhere = (m: MailMessage) => {
    const hosts = linksIn({ text: m.text, html: m.html }).map((l) => { try { return new URL(l).hostname.toLowerCase(); } catch { return ""; } }).filter((h) => h.endsWith(`.${family}`));
    return hosts.length > 0 && !hosts.includes(site);
  };
  const linksHere = new Set(messages.filter((m) => backHere(m).length).map((m) => m.id));
  const candidates = messages.filter((m) => !elsewhere(m)).map((m) => ({ id: m.id, receivedAt: m.receivedAt, from: [m.from, ...backHere(m)].join("\n"), subject: m.subject, text: m.text, html: m.html }));
  const opts = {
    companyHints: [...req.companyHints, ...(tenant ? [tenant] : []), ...(siteName ? [siteName] : [])],
    ignoreMessageIds: [...req.ignoreMessageIds, ...(await taken()).map((t) => t.id)],
    baselineTimestamp: req.baselineTimestamp,
    extract: readCode,
  };
  // The surest first: messages that link back here or come from this Oracle site's own sender; then any that names the employer.
  const sure = candidates.filter((c) => linksHere.has(c.id) || (!!tenant && oracleTenant(c.from) === tenant));
  let pick = pickOtp(sure, opts);
  if (!pick.otp) pick = pickOtp(candidates, opts);
  const seenMessageIds = read.messages.map((m) => m.id);
  if (pick.otp) { await take(pick.messageId); return { ...pick, seenMessageIds }; }
  return { ...pick, seenMessageIds };
}

// ---- employers' replies: read in this browser, verdicts only to Kestrel (outcomes.ts) ----------------------

const OUTCOMES = "kestrel-outcomes";
interface OutcomeStore extends OutcomeState { seen: string[] }
async function getOutcomes(): Promise<OutcomeStore> {
  const { outcomes } = await chrome.storage.local.get("outcomes");
  return { on: false, found: 0, seen: [], ...((outcomes as Partial<OutcomeStore> | undefined) ?? {}) };
}
const outcomeState = ({ seen: _seen, ...s }: OutcomeStore): OutcomeState => s;
let scanning: Promise<OutcomeState> | null = null;
function scanOutcomes(): Promise<OutcomeState> {
  scanning ??= (async () => {
    const st = await getOutcomes();
    const auth = await getAuth();
    if (!st.on || !auth) return outcomeState(st);
    // The first look goes back sixty days; after that, from a little before the last look that finished.
    const since = st.lastScan ? st.lastScan - 6 * 3600_000 : Date.now() - 60 * 864e5;
    const list = await mail.listIds(OUTCOME_QUERY, since, st.lastScan ? 100 : 300, auth.apiBase, auth.token);
    if (!list.ok) { const next = { ...st, lastError: list.message }; await chrome.storage.local.set({ outcomes: next }); return outcomeState(next); }
    const seen = new Set(st.seen);
    const todo = list.ids.filter((id) => !seen.has(id));
    let cur: OutcomeStore = { ...st, lastError: undefined };
    let refs: AppRef[] | null = null;
    // A few at a time, saving as it goes: if Gmail stops it partway, the next look carries on from there.
    for (let i = 0; i < todo.length; i += OUTCOME_CHUNK) {
      const chunk = todo.slice(i, i + OUTCOME_CHUNK);
      const msgs: MailMessage[] = [];
      for (const id of chunk) msgs.push(await mail.readMessage(id));
      refs ??= (await api<{ refs: AppRef[] }>(auth, "/api/ext/outcomes")).refs;
      const events = await verdicts(msgs, refs);
      if (events.length) await api(auth, "/api/ext/outcomes", { method: "POST", body: JSON.stringify({ events }) });
      cur = { ...cur, found: cur.found + events.length, seen: [...chunk, ...cur.seen].slice(0, 3000), progress: i + chunk.length < todo.length ? `${i + chunk.length} of ${todo.length}` : undefined };
      await chrome.storage.local.set({ outcomes: cur });
    }
    const next: OutcomeStore = { ...cur, on: true, lastScan: Date.now(), progress: undefined, lastError: undefined };
    await chrome.storage.local.set({ outcomes: next });
    return outcomeState(next);
  })().catch(async (e) => {
    // What was read before the stop is kept (saved chunk by chunk above); only the reason is added.
    const st = await getOutcomes();
    const next = { ...st, lastError: e instanceof Error ? e.message : String(e) };
    await chrome.storage.local.set({ outcomes: next });
    return outcomeState(next);
  }).finally(() => { scanning = null; });
  return scanning;
}
const OUTCOME_CHUNK = 20;
const ensureOutcomes = () => chrome.alarms.get(OUTCOMES).then((a) => { if (!a) void chrome.alarms.create(OUTCOMES, { periodInMinutes: 30, delayInMinutes: 2 }); }).catch(() => {});
chrome.runtime.onStartup.addListener(() => void ensureOutcomes());
void ensureOutcomes();
chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === OUTCOMES) void scanOutcomes(); });

async function handle(req: Request, sender?: chrome.runtime.MessageSender): Promise<unknown> {
  if (req.type === "account:status") return accountStatus(await getSecret());
  if (req.type === "mail:status") return mail.status();
  if (req.type === "account:set" || req.type === "account:clear" || req.type === "mail:connect" || req.type === "mail:disconnect" || req.type === "mail:clientId" || req.type === "mail:check" || req.type.startsWith("outcomes:")) {
    // Only from the extension's own toolbar popup, or from the Kestrel app through its bridge: never from an application page.
    const app = (await getAuth())?.apiBase ?? __DEFAULT_APP_ORIGIN__;
    const from = sender?.url ?? "";
    const ours = sender?.id === chrome.runtime.id && (!sender.tab || from.startsWith(chrome.runtime.getURL("")) || from.startsWith(`${app}/`));
    if (!ours) throw new ApiError(req.type.startsWith("mail:") ? "Gmail can only be connected from Kestrel itself" : "The job-site password can only be set from Kestrel itself");
  }
  if (req.type === "mail:clientId") return mail.setClientId(req.clientId);
  if (req.type === "mail:check") return mail.check();
  if (req.type === "mail:disconnect") return mail.disconnect();
  if (req.type === "mail:connect") {
    // Google's window opens on the address the candidate applies with.
    const auth = await getAuth();
    const boot = auth ? await bootstrap(auth).catch(() => null) : null;
    return mail.connect(boot ? boot.profile.account.email || boot.profile.basics.email : undefined);
  }
  if (req.type === "mail:find") return findMail(req, sender);
  if (req.type === "otp:get") return getEmailOtp(req, sender);
  if (req.type === "outcomes:status") return outcomeState(await getOutcomes());
  if (req.type === "outcomes:set") {
    const st = await getOutcomes();
    await chrome.storage.local.set({ outcomes: { ...st, on: req.on, lastError: undefined } });
    return req.on ? scanOutcomes() : outcomeState({ ...st, on: false });
  }
  if (req.type === "outcomes:scan") return scanOutcomes();
  if (req.type === "account:set") {
    const prev = await getSecret();
    const next: Secret = { password: req.password, sites: prev?.password === req.password ? prev.sites : {} };
    await chrome.storage.local.set({ account: next });
    return accountStatus(next);
  }
  if (req.type === "account:clear") { await chrome.storage.local.remove("account"); return accountStatus(null); }
  if (req.type === "account:secret") {
    const host = await onApplicantSystem(sender);
    const s = await getSecret();
    return host && s?.password ? { password: s.password, known: !!s.sites[host] } : null;
  }
  // A sign-in often ends in a new page, so the script that tried it is gone before it can see how it went.
  // The attempt is noted per tab, and becomes "there is an account on this site" when that tab reaches a form.
  if (req.type === "account:forget") {
    const host = await onApplicantSystem(sender);
    const s = await getSecret();
    if (host && s?.sites[host]) { const sites = { ...s.sites }; delete sites[host]; await chrome.storage.local.set({ account: { ...s, sites } }); }
    return null;
  }
  if (req.type === "account:known" || req.type === "account:through") {
    const host = await onApplicantSystem(sender);
    const tab = sender?.tab?.id;
    if (!host || tab == null) return null;
    const { accountPending } = await chrome.storage.session.get("accountPending");
    const pending = (accountPending as Record<string, string> | undefined) ?? {};
    if (req.type === "account:known") {
      await chrome.storage.session.set({ accountPending: { ...pending, [tab]: host } });
    } else if (pending[tab]) {
      const s = await getSecret();
      if (s) await chrome.storage.local.set({ account: { ...s, sites: { ...s.sites, [pending[tab]]: Date.now() } } });
      delete pending[tab];
      await chrome.storage.session.set({ accountPending: pending });
    }
    return null;
  }
  if (req.type === "connect") {
    const auth: Auth = { token: req.token, apiBase: req.apiBase.replace(/\/$/, "") };
    const data = await bootstrap(auth, true); // proves the token works before we keep it
    auth.email = data.user.email;
    await chrome.storage.local.set({ auth });
    return { connected: true, email: auth.email, apiBase: auth.apiBase } satisfies Status;
  }
  if (req.type === "disconnect") {
    await chrome.storage.local.remove("auth");
    await chrome.storage.session.remove("bootstrap");
    return { connected: false } satisfies Status;
  }

  const auth = await getAuth();
  if (req.type === "status") return (auth ? { connected: true, email: auth.email, apiBase: auth.apiBase } : { connected: false, apiBase: __DEFAULT_APP_ORIGIN__ }) satisfies Status;
  if (req.type === "openApp") {
    await chrome.tabs.create({ url: `${auth?.apiBase ?? __DEFAULT_APP_ORIGIN__}${req.path ?? "/app"}` });
    return null;
  }
  if (req.type === "autopilot:status") { const ap = await getAp(); return { running: ap.running, note: ap.note } satisfies AutopilotStatus; }
  if (req.type === "autopilot:hello") {
    const ap = await getAp();
    if (!(ap.running && ap.current && sender?.tab?.id === ap.current.tabId)) return null;
    if (!ap.current.helloAt) await chrome.storage.session.set({ autopilot: { ...ap, current: { ...ap.current, helloAt: Date.now() } } });
    return { run: ap.current.run, settings: ap.current.settings } satisfies AutopilotJob;
  }
  if (req.type === "autopilot:pressed") {
    const ap = await getAp();
    if (ap.current && sender?.tab?.id === ap.current.tabId && !ap.current.pressedAt) await chrome.storage.session.set({ autopilot: { ...ap, current: { ...ap.current, pressedAt: req.at } } });
    return null;
  }
  if (!auth) throw new ApiError("Connect the extension to your Kestrel account first", 401);

  switch (req.type) {
    case "autopilot:start": {
      const status = await setAp({ running: true, note: "Starting…", done: 0 });
      void apNext();
      return status;
    }
    case "autopilot:stop": {
      const ap = await getAp();
      // Put the in-flight application back in the queue; its tab is left as it is.
      if (ap.current) await api(auth, `/api/ext/autopilot/${ap.current.run.id}`, { method: "POST", body: JSON.stringify({ state: "queued", reason: "" }) }).catch(() => {});
      await chrome.alarms.clear(WATCHDOG);
      return setAp({ running: false, note: "Stopped", done: ap.done });
    }
    case "autopilot:result": {
      const ap = await getAp();
      if (!ap.current || sender?.tab?.id !== ap.current.tabId) return null;
      await apFinish(req.payload, req.payload.state === "submitted" || req.payload.state === "failed" || req.payload.state === "skipped");
      return null;
    }
    case "bootstrap": return bootstrap(auth, req.force);
    case "resume": return api(auth, "/api/ext/resume");
    case "draft": {
      // A model can take a minute; a worker's request may not. The server hands back a ticket and writes
      // on in the background: ask every two seconds until the drafts are there.
      let out = await api<DraftResponse>(auth, "/api/ext/draft", { method: "POST", body: JSON.stringify(req.payload) });
      for (const until = Date.now() + 110_000; out.pending && Date.now() < until; ) {
        await new Promise((r) => setTimeout(r, 2000));
        out = await api<DraftResponse>(auth, `/api/ext/draft?id=${encodeURIComponent(out.pending)}`);
      }
      if (out.pending) throw new ApiError("Drafting took too long. Try again in a moment.");
      return out;
    }
    case "agent:step": {
      // Like drafts: a step may take the model a minute, so the server hands back a ticket to ask about.
      let out = await api<AgentStepResponse>(auth, "/api/ext/agent", { method: "POST", body: JSON.stringify(req.payload) });
      for (const until = Date.now() + 170_000; out.pending && Date.now() < until; ) {
        await new Promise((r) => setTimeout(r, 1500));
        out = await api<AgentStepResponse>(auth, `/api/ext/agent?id=${encodeURIComponent(out.pending)}`);
      }
      if (out.pending) throw new ApiError("The agent took too long on this page.");
      return out;
    }
    case "saveAnswers": {
      const out = await api(auth, "/api/ext/answers", { method: "POST", body: JSON.stringify(req.payload) });
      await chrome.storage.session.remove("bootstrap"); // answer memory changed
      return out;
    }
    case "logApplication": return api(auth, "/api/ext/applications", { method: "POST", body: JSON.stringify(req.payload) });
  }
}

chrome.runtime.onMessage.addListener((req: Request, sender, sendResponse: (r: Response<unknown>) => void) => {
  // A content script in a background tab keeps time here: Chrome throttles that tab's timers (to once a
  // second, then once a minute), which would stretch a multi-step application past Autopilot's limit.
  if (req.type === "wait") {
    setTimeout(() => sendResponse({ ok: true, data: null }), Math.max(0, Math.min(Number(req.ms) || 0, 60_000)));
    void noteActivity(sender);
    return true;
  }
  void noteActivity(sender);
  if (req.type === "trace:add") {
    void (async () => {
      const { devTrace, devTraceLog } = await chrome.storage.local.get(["devTrace", "devTraceLog"]);
      if (!devTrace) return;
      const entry = JSON.stringify(req.entry).slice(0, 6000);
      await chrome.storage.local.set({ devTraceLog: [...((devTraceLog as unknown[]) ?? []), entry].slice(-80) });
    })().catch(() => { /* a trace is best effort */ });
    sendResponse({ ok: true, data: null });
    return true;
  }
  if (req.type === "dev:trace") {
    void (async () => {
      const unpacked = !("update_url" in chrome.runtime.getManifest());
      if (!unpacked) return { on: false, entries: [] };
      if (req.action === "on" || req.action === "off") await chrome.storage.local.set({ devTrace: req.action === "on" });
      if (req.action === "clear") await chrome.storage.local.set({ devTraceLog: [] });
      const { devTrace, devTraceLog } = await chrome.storage.local.get(["devTrace", "devTraceLog"]);
      return { on: !!devTrace, entries: req.action === "read" ? ((devTraceLog as unknown[]) ?? []) : [] };
    })().then((data) => sendResponse({ ok: true, data }), (e) => sendResponse({ ok: false, error: String(e) }));
    return true;
  }
  if (req.type === "dev:reload") {
    // Developer copies only (loaded unpacked, so no update_url): pick up a fresh build without a trip to chrome://extensions.
    const unpacked = !("update_url" in chrome.runtime.getManifest());
    sendResponse({ ok: true, data: unpacked });
    if (unpacked) setTimeout(() => chrome.runtime.reload(), 200);
    return true;
  }
  if (req.type === "autopilot:front") {
    void bringForward(req.on, sender).then((ok) => sendResponse({ ok: true, data: ok }), () => sendResponse({ ok: true, data: false }));
    return true;
  }
  handle(req, sender)
    .then((data) => sendResponse({ ok: true, data }))
    .catch((e) => sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e), status: e instanceof ApiError ? e.status : undefined }));
  return true; // async response
});

chrome.runtime.onInstalled.addListener((details) => {
  void ensureSchedule();
  if (details.reason === "install") void chrome.tabs.create({ url: `${__DEFAULT_APP_ORIGIN__}/app/extension?installed=1` });
});
