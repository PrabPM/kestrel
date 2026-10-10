import type { Bootstrap } from "@kestrel/shared";
import type { AutopilotJob, AutopilotResult, AutopilotStatus, Request, Response, Status } from "./messages";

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

interface Ap { running: boolean; note: string; done: number; current?: AutopilotJob & { tabId: number; startedAt: number } }
const WATCHDOG = "kestrel-autopilot-watchdog";
const RUN_LIMIT_MS = 4 * 60_000;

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
  if (Date.now() - ap.current.startedAt > RUN_LIMIT_MS) await apFinish({ state: "failed", reason: "Timed out waiting for the application page", url: ap.current.run.url }, false);
});

chrome.tabs.onRemoved.addListener(async (tabId) => {
  const ap = await getAp();
  if (ap.current?.tabId === tabId) await apFinish({ state: "failed", reason: "The tab was closed before the application finished", url: ap.current.run.url }, false);
});

async function handle(req: Request, sender?: chrome.runtime.MessageSender): Promise<unknown> {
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
    return ap.running && ap.current && sender?.tab?.id === ap.current.tabId ? ({ run: ap.current.run, settings: ap.current.settings } satisfies AutopilotJob) : null;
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
    case "draft": return api(auth, "/api/ext/draft", { method: "POST", body: JSON.stringify(req.payload) });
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
