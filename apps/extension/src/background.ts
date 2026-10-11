import type { Bootstrap, DraftResponse } from "@kestrel/shared";
import { ATS, detectAts } from "./engine/ats";
import { isCandidatePage } from "./engine/account";
import type { AccountStatus, AutopilotJob, AutopilotResult, AutopilotStatus, Request, Response, Status } from "./messages";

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
const RUN_LIMIT_MS = 4 * 60_000;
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

chrome.alarms.onAlarm.addListener(async (alarm) => {
  if (alarm.name !== WATCHDOG) return;
  const ap = await getAp();
  if (!ap.running) return void chrome.alarms.clear(WATCHDOG);
  if (!ap.current) return void apNext(); // the worker was restarted between applications
  if (!ap.current.helloAt && Date.now() - ap.current.startedAt > HELLO_LIMIT_MS) {
    return void apFinish({ state: "failed", stop: "no_form", reason: "The application page did not load, or it sits on a site Kestrel does not run on yet. The tab is open if you want to apply there yourself.", url: ap.current.run.url }, false);
  }
  if (Date.now() - ap.current.startedAt > RUN_LIMIT_MS) await apFinish(ap.current.pressedAt ? pressedThenSilent(ap.current.run.url, "the page never confirmed it") : { state: "failed", reason: "Timed out waiting for the application page", url: ap.current.run.url }, false);
});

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

async function handle(req: Request, sender?: chrome.runtime.MessageSender): Promise<unknown> {
  if (req.type === "account:status") return accountStatus(await getSecret());
  if (req.type === "account:set" || req.type === "account:clear") {
    // Only from the extension's own toolbar popup, or from the Kestrel app through its bridge: never from an application page.
    const app = (await getAuth())?.apiBase ?? __DEFAULT_APP_ORIGIN__;
    const from = sender?.url ?? "";
    const ours = sender?.id === chrome.runtime.id && (!sender.tab || from.startsWith(chrome.runtime.getURL("")) || from.startsWith(`${app}/`));
    if (!ours) throw new ApiError("The job-site password can only be set from Kestrel itself");
  }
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
    case "saveAnswers": {
      const out = await api(auth, "/api/ext/answers", { method: "POST", body: JSON.stringify(req.payload) });
      await chrome.storage.session.remove("bootstrap"); // answer memory changed
      return out;
    }
    case "logApplication": return api(auth, "/api/ext/applications", { method: "POST", body: JSON.stringify(req.payload) });
  }
}

chrome.runtime.onMessage.addListener((req: Request, sender, sendResponse: (r: Response<unknown>) => void) => {
  handle(req, sender)
    .then((data) => sendResponse({ ok: true, data }))
    .catch((e) => sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e), status: e instanceof ApiError ? e.status : undefined }));
  return true; // async response
});

chrome.runtime.onInstalled.addListener((details) => {
  if (details.reason === "install") void chrome.tabs.create({ url: `${__DEFAULT_APP_ORIGIN__}/app/extension?installed=1` });
});
