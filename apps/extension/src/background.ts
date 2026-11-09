import type { AgentStepResponse, Bootstrap, DraftResponse } from "@kestrel/shared";
import { ATS, detectAts } from "./engine/ats";
import { ACCOUNT_HOSTS, ACCOUNT_SYSTEMS, AWAITING, isCandidatePage, needsOwnTab } from "./engine/account";
import { findVerification, linksIn, mailSources, oracleTenant, readCode, tenantHost, type CodeInbox } from "./engine/mail";
import { pickOtp } from "./engine/otp";
import * as mail from "./gmail";
import { OUTCOME_QUERY, verdicts } from "./outcomes";
import type { AppRef } from "@kestrel/shared";
import type { MailMessage } from "./engine/mail";
import type { AccountStatus, AutopilotJob, AutopilotResult, AutopilotStatus, MailFind, OtpResult, OutcomeState, Request, Response, Status } from "./messages";
import { backOnScreen, type Place } from "./place";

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

// ---- Autopilot: several applications at once, side by side on Kestrel's Autopilot page ----------------

/** One application under way. */
type Lane = AutopilotJob & {
  tabId: number;
  /** The frame on the Autopilot page it shows in (learnt when that frame's script says hello). */
  frameId?: number;
  /** A site that keeps the candidate signed in: filled in a tab of its own, one such at a time. */
  account?: boolean;
  startedAt: number; helloAt?: number; pressedAt?: number;
};
interface Ap {
  running: boolean; note: string; done: number;
  /**
   * In-page mode: the Kestrel tab whose Autopilot page shows the applications in frames, as Jobright's agent does
   * (owner, 8 Nov 2026: "why the need for new tabs?"). Unset: each application gets a tab.
   */
  host?: number;
  /** The applications under way (owner, 8 Nov 2026: "can we deploy multiple agents to speed up the process"). */
  lanes?: Lane[];
  /** One application at a time, before lanes: read after an update from an older build, never written. */
  current?: Lane;
}
/**
 * How many at once. Frames on the Autopilot page are drawn, so their timers run at full speed; a background tab's are
 * throttled and some of its lists do not open, so without the page there are fewer. Sites that keep the candidate signed
 * in run one at a time, since one may need its tab brought forward for its account step.
 */
const FRAME_LANES = 3;
const TAB_LANES = 2;
const ACCOUNT_LANES = 1;
/**
 * Workday tenants are each a site of their own, and each one's emails link back to it, so several can run side by side
 * (owner, 8 Nov 2026: "take a fleet of agents to do 100 workday ones"). Every other site that keeps the candidate signed in
 * still runs one at a time: an Oracle code can come from oracle.com under the employer's name alone, with nothing to
 * tell two Oracle sites apart.
 */
const WORKDAY_LANES = 3;
const WORKDAY_HOSTS = ["myworkdayjobs.com", "myworkdaysite.com", "workday.com"];
const onWorkday = (url: string) => { try { const h = new URL(url).hostname.toLowerCase(); return WORKDAY_HOSTS.some((w) => h === w || h.endsWith(`.${w}`)); } catch { return false; } };
const OTHER_ACCOUNT_HOSTS = ACCOUNT_HOSTS.filter((h) => !WORKDAY_HOSTS.includes(h));
const lanesOf = (ap: Ap): Lane[] => ap.lanes ?? (ap.current ? [ap.current] : []);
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

/**
 * Every change to the Autopilot state goes through here, one at a time: with several applications reporting at
 * once, two read-modify-writes of the same state would otherwise undo each other. Only event handlers call it;
 * what they call (apFinish, setAp…) runs inside it and never calls it again.
 */
let apChain: Promise<unknown> = Promise.resolve();
function serial<T>(fn: () => Promise<T>): Promise<T> {
  const p = apChain.then(fn, fn);
  apChain = p.catch(() => {});
  return p;
}

async function getAp(): Promise<Ap> {
  const { autopilot } = await chrome.storage.session.get("autopilot");
  return (autopilot as Ap | undefined) ?? { running: false, note: "", done: 0 };
}
const view = (l: Lane) => ({ runId: l.run.id, url: l.run.url, title: l.run.title, company: l.run.company });
const apStatus = (ap: Ap): AutopilotStatus => {
  const lanes = lanesOf(ap);
  const frames = lanes.filter((l) => l.framed).map(view);
  const tabs = lanes.filter((l) => !l.framed).map(view);
  return { running: ap.running, note: ap.note, here: ap.running && ap.host != null, frames, tabs, frame: frames[0] ?? null, away: ap.running && ap.host != null && tabs.length > 0 };
};
async function setAp(ap: Ap): Promise<AutopilotStatus> {
  if (ap.current) ap = { ...ap, lanes: lanesOf(ap), current: undefined };
  await chrome.storage.session.set({ autopilot: ap });
  // Kept where an update of the extension does not wipe it, so a run the candidate started carries on after one (resumeAfterUpdate).
  await (ap.running ? chrome.storage.local.set({ apResume: { ap, at: Date.now() } }) : chrome.storage.local.remove("apResume")).catch(() => {});
  const status = apStatus(ap);
  // Tell any open Kestrel tabs so the Autopilot page can follow along.
  const auth = await getAuth();
  if (auth) {
    const tabs = await chrome.tabs.query({ url: `${auth.apiBase}/*` }).catch(() => []);
    for (const t of tabs) if (t.id != null) chrome.tabs.sendMessage(t.id, { type: "kestrel:autopilot", ...status }).catch(() => {});
  }
  return status;
}
/** "Applying to 3: Ramp · Gusto · Stripe" */
function laneNote(lanes: Lane[]): string {
  if (!lanes.length) return "Getting the next application…";
  if (lanes.length === 1) return `Applying: ${lanes[0].run.title} · ${lanes[0].run.company}`;
  return `Applying to ${lanes.length} at once: ${lanes.map((l) => l.run.company).join(" · ")}`;
}

/** Opens one more application if a lane is free, and asks for the next one after it. Called through serial(). */
async function apFill(): Promise<void> {
  const ap = await getAp();
  const auth = await getAuth();
  if (!ap.running || !auth) return;
  const lanes = lanesOf(ap);
  const host = ap.host != null ? await chrome.tabs.get(ap.host).catch(() => null) : null;
  const inPage = !!host?.url && onAutopilotPage(host.url, auth.apiBase);
  const workdayFree = lanes.filter((l) => l.account && onWorkday(l.run.url)).length < WORKDAY_LANES;
  const accountFree = lanes.filter((l) => l.account && !onWorkday(l.run.url)).length < ACCOUNT_LANES;
  const otherFree = lanes.filter((l) => !l.account).length < (inPage ? FRAME_LANES : TAB_LANES);
  if (!workdayFree && !accountFree && !otherFree) return;
  // A lane of one kind free and not another: the server passes over postings of the busy kinds, leaving them queued.
  const busy = [...(workdayFree ? [] : WORKDAY_HOSTS), ...(accountFree ? [] : OTHER_ACCOUNT_HOSTS)];
  const filter = otherFree
    ? (busy.length ? { avoid: busy } : {})
    : { only: [...(workdayFree ? WORKDAY_HOSTS : []), ...(accountFree ? OTHER_ACCOUNT_HOSTS : [])] };
  let next: { run: AutopilotJob["run"] | null; reason?: string; waiting?: boolean; settings: AutopilotJob["settings"] };
  try {
    next = await api(auth, "/api/ext/autopilot/next", { method: "POST", body: JSON.stringify({ busy: lanes.map((l) => l.run.id), ...filter }) });
  } catch (e) {
    if (!lanes.length) await setAp({ ...ap, running: false, note: e instanceof Error ? e.message : "Could not reach Kestrel" });
    return;
  }
  if (!next.run) {
    // Nothing of the free kind: the lanes at work carry on, and ask again as each finishes.
    if (lanes.length || next.waiting) return;
    await setAp({ ...ap, running: false, host: undefined, lanes: [], note: ap.done ? `Finished — ${ap.done} application${ap.done === 1 ? "" : "s"} handled. ${next.reason ?? ""}`.trim() : next.reason ?? "Nothing to do" });
    await chrome.alarms.clear(WATCHDOG);
    await allowFrames(null);
    return;
  }
  // In-page mode, while its Kestrel tab is still on the Autopilot page: the page shows the application in a frame
  // (setAp tells it which), and that frame's script says hello as a tab's would. Otherwise a background tab, as before.
  const ats = (() => { try { return detectAts(new URL(next.run!.url)); } catch { return null; } })();
  // A site that keeps the candidate signed in does not keep them signed in inside a frame, and SmartRecruiters' form does
  // not move on there: they get a tab (engine/account.ts).
  const signsIn = !!ats && ACCOUNT_SYSTEMS.includes(ats.id);
  const here = inPage && !(ats && needsOwnTab(ats.id));
  let tabId = host?.id;
  if (here) await allowFrames(tabId!);
  else tabId = (await chrome.tabs.create({ url: next.run.url, active: false })).id!;
  const lane: Lane = { run: next.run, settings: next.settings, tabId: tabId!, framed: here || undefined, account: signsIn || undefined, startedAt: Date.now() };
  const all = [...lanes, lane];
  await setAp({ ...ap, host: host ? ap.host : undefined, lanes: all, note: laneNote(all) });
  await chrome.alarms.create(WATCHDOG, { periodInMinutes: 0.5 });
  if (here) setTimeout(() => void serial(() => frameRefused(next.run!.id)), FRAME_HELLO_MS + 1000);
  // The next lane a moment later: this is one person's browser, not a crawler.
  setTimeout(() => void serial(apFill), 2500 + Math.random() * 2500);
}

const onAutopilotPage = (url: string, apiBase: string) => url.startsWith(`${apiBase}/app/autopilot`);
/** How long a frame may stay silent before its application is moved to a tab of its own. */
const FRAME_HELLO_MS = 30_000;
const FRAME_RULE = 4101;
/**
 * Lets application sites show inside the frames on Kestrel's Autopilot page, in that one tab and nowhere else: their
 * "never inside another page" headers (X-Frame-Options, and Content-Security-Policy, which carries frame-ancestors and
 * cannot be edited in part) are dropped for frames in that tab. Jobright's agent page does the same through its
 * extension. Only hosts this extension may read are touched; any other site keeps its headers and gets a tab.
 */
async function allowFrames(tabId: number | null): Promise<void> {
  const addRules: chrome.declarativeNetRequest.Rule[] = tabId == null ? [] : [{
    id: FRAME_RULE, priority: 1,
    action: { type: "modifyHeaders" as chrome.declarativeNetRequest.RuleActionType, responseHeaders: [
      { header: "x-frame-options", operation: "remove" as chrome.declarativeNetRequest.HeaderOperation },
      { header: "content-security-policy", operation: "remove" as chrome.declarativeNetRequest.HeaderOperation },
    ] },
    condition: { tabIds: [tabId], resourceTypes: ["sub_frame" as chrome.declarativeNetRequest.ResourceType] },
  }];
  await chrome.declarativeNetRequest.updateSessionRules({ removeRuleIds: [FRAME_RULE], addRules }).catch(() => {});
}
/** The lane's place in the state, swapped for `next` (or dropped, when `next` is null). */
const withLane = (ap: Ap, runId: string, next: Lane | null): Ap => ({ ...ap, lanes: lanesOf(ap).flatMap((l) => (l.run.id !== runId ? [l] : next ? [next] : [])), current: undefined });
/**
 * A frame never spoke: the site would not open inside Kestrel's page (a header the rule cannot reach, a page that
 * leaves frames), or it is not one Kestrel runs on. That application goes on in a background tab of its own.
 */
async function frameRefused(runId: string): Promise<void> {
  const ap = await getAp();
  const lane = lanesOf(ap).find((l) => l.run.id === runId);
  if (!ap.running || !lane?.framed || lane.helloAt || Date.now() - lane.startedAt < FRAME_HELLO_MS) return;
  const tab = await chrome.tabs.create({ url: lane.run.url, active: false });
  await setAp({ ...withLane(ap, runId, { ...lane, tabId: tab.id!, framed: undefined, frameId: undefined, startedAt: Date.now(), helloAt: undefined }), note: `${lane.run.company} would not open inside Kestrel, so it is being filled in a tab of its own` });
}

/** One application is over: its result to the server, its lane freed, the next one asked for. Called through serial(). */
async function apFinish(runId: string, result: AutopilotResult, closeTab: boolean): Promise<void> {
  const ap = await getAp();
  const auth = await getAuth();
  const lane = lanesOf(ap).find((l) => l.run.id === runId);
  if (!lane) return;
  result = { ...result, pressedAt: result.pressedAt ?? lane.pressedAt };
  if (auth) await api(auth, `/api/ext/autopilot/${lane.run.id}`, { method: "POST", body: JSON.stringify(result) }).catch(() => {});
  // Finished applications are closed; anything waiting on the candidate stays open, already filled. In a frame, the
  // next application simply takes its place: one waiting on the candidate is in the queue, to open from there.
  if (closeTab && !lane.framed) setTimeout(() => chrome.tabs.remove(lane.tabId).catch(() => {}), 1200);
  const rest = withLane(ap, runId, null);
  const what = result.state === "skipped" ? `Skipped ${lane.run.title}: ${(result.reason || "not applied to").replace(/\.$/, "")}` : `${result.state === "submitted" ? "Submitted" : result.state === "ready" ? "Filled, waiting for you" : result.state === "needs_you" ? "Needs you" : "Could not complete"}: ${lane.run.title}`;
  await setAp({ ...rest, done: ap.done + 1, note: what });
  // A short, uneven pause before the lane takes the next one: this is one person's browser, not a crawler.
  setTimeout(() => void serial(apFill), 2500 + Math.random() * 2500);
}
/**
 * Puts the applications under way back (Stop, the Kestrel page closed or left): back in the queue, or, once Submit
 * was pressed, left for the candidate to check. Tabs of their own are left as they are. Returns the state without them.
 */
async function apRequeue(ap: Ap, which: (l: Lane) => boolean, why: string): Promise<Ap> {
  const auth = await getAuth();
  const back = lanesOf(ap).filter(which);
  for (const l of back) {
    const result = l.pressedAt ? pressedThenSilent(l.run.url, why) : { state: "queued", reason: "" };
    if (auth) await api(auth, `/api/ext/autopilot/${l.run.id}`, { method: "POST", body: JSON.stringify(result) }).catch(() => {});
  }
  return { ...ap, lanes: lanesOf(ap).filter((l) => !which(l)), current: undefined };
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
  await setAp({ running: true, note: `Scheduled run: ${r.queued} new match${r.queued === 1 ? "" : "es"} queued`, done: 0, lanes: [] });
  void serial(apFill);
}
const ensureSchedule = () => chrome.alarms.get(SCHEDULE).then((a) => { if (!a) void chrome.alarms.create(SCHEDULE, { periodInMinutes: 5, delayInMinutes: 1 }); }).catch(() => {});
chrome.runtime.onStartup.addListener(() => void ensureSchedule());
void ensureSchedule();
chrome.alarms.onAlarm.addListener((alarm) => { if (alarm.name === SCHEDULE) void serial(checkSchedule); });

const laneKey = (tabId: number, frameId?: number) => `${tabId}:${frameId ?? 0}`;
chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name !== WATCHDOG) return;
  void serial(async () => {
    const ap = await getAp();
    if (!ap.running) return void chrome.alarms.clear(WATCHDOG);
    const lanes = lanesOf(ap);
    const { apActive } = await chrome.storage.session.get("apActive");
    const seen = (apActive as Record<string, number> | undefined) ?? {};
    for (const lane of lanes) {
      if (lane.framed && !lane.helloAt) { await frameRefused(lane.run.id); continue; }
      if (!lane.helloAt && Date.now() - lane.startedAt > HELLO_LIMIT_MS) {
        await apFinish(lane.run.id, { state: "failed", stop: "no_form", reason: "The application page did not load, or it sits on a site Kestrel does not run on yet. The tab is open if you want to apply there yourself.", url: lane.run.url }, false);
        continue;
      }
      const active = seen[laneKey(lane.tabId, lane.framed ? lane.frameId : undefined)] ?? 0;
      const quietFor = Date.now() - Math.max(lane.startedAt, lane.helloAt ?? 0, active);
      const runFor = Date.now() - lane.startedAt;
      if (quietFor > RUN_LIMIT_MS || runFor > RUN_HARD_LIMIT_MS) {
        const reason = quietFor > RUN_LIMIT_MS ? "Timed out: the application page stopped responding" : `Stopped after ${Math.round(RUN_HARD_LIMIT_MS / 60_000)} minutes on one application`;
        await apFinish(lane.run.id, lane.pressedAt ? pressedThenSilent(lane.run.url, "the page never confirmed it") : { state: "failed", reason, url: lane.run.url }, false);
      }
    }
    // The worker was restarted between applications, or a lane is free: fill it.
    void serial(apFill);
  });
});

/**
 * Which application a message is about. A frame on the Autopilot page is known by its name (the run it was opened
 * for) or, once it has said hello, by its frame id; a tab of its own by the tab. Null for anything else.
 */
function laneFor(ap: Ap, sender: chrome.runtime.MessageSender | undefined, hint: { lane?: string; runId?: string } = {}): Lane | null {
  const tabId = sender?.tab?.id;
  if (tabId == null) return null;
  const lanes = lanesOf(ap);
  const id = hint.runId ?? (hint.lane?.startsWith("kestrel-run:") ? hint.lane.slice("kestrel-run:".length) : undefined);
  if (id) return lanes.find((l) => l.run.id === id && l.tabId === tabId) ?? null;
  if (tabId === ap.host) {
    const framed = lanes.filter((l) => l.framed);
    const bound = framed.find((l) => l.frameId != null && l.frameId === sender?.frameId);
    if (bound) return bound;
    // A frame that lost its name (a site that sets window.name): the one lane in it, or the one on its site still to speak.
    if (framed.length === 1) return framed[0];
    const origin = (() => { try { return new URL(sender?.url ?? "").origin; } catch { return ""; } })();
    const silent = framed.filter((l) => !l.helloAt && (() => { try { return new URL(l.run.url).origin === origin; } catch { return false; } })());
    return silent.length === 1 ? silent[0] : null;
  }
  return lanes.find((l) => !l.framed && l.tabId === tabId) ?? null;
}

/**
 * Chrome does not draw a background tab, and some lists (BambooHR's) only open on a drawn page. Autopilot's
 * own tab may ask to be shown while it retries those, and then the tab the candidate was on is given back.
 * Only the tab of an application under way may ask: its own tab, or for one shown inside Kestrel's Autopilot page,
 * that page's tab (a frame is drawn only when its page is; frames used to be refused). Several frames share that tab,
 * so it is given back only when the last of them that asked is done.
 */
let front: { tabId: number; windowId: number; giveBack: number | null; holders: Set<string> } | null = null;
/** The page (tab and frame) of an application under way. */
const atWork = (ap: Ap, key: string) => lanesOf(ap).some((l) => laneKey(l.tabId, l.framed ? l.frameId : undefined) === key);
/** One entry in the developer trace (dev:trace), when it is on. Best effort. */
async function addTrace(entry: unknown): Promise<void> {
  try {
    const { devTrace, devTraceLog } = await chrome.storage.local.get(["devTrace", "devTraceLog"]);
    if (!devTrace) return;
    await chrome.storage.local.set({ devTraceLog: [...((devTraceLog as unknown[]) ?? []), JSON.stringify(entry).slice(0, 6000)].slice(-80) });
  } catch { /* a trace is best effort */ }
}

async function bringForward(on: boolean, sender?: chrome.runtime.MessageSender, place?: Place, raise?: boolean): Promise<boolean> {
  const ap = await getAp();
  const tab = sender?.tab;
  if (!ap.running || !tab?.id || !lanesOf(ap).some((l) => l.tabId === tab.id)) return false;
  const holder = laneKey(tab.id, sender?.frameId);
  if (on) {
    // One tab in front at a time. With several Workday tabs at once, a second tab that came forward over the first took
    // the first for "the candidate's tab" and the candidate's own tab was never given back (8 Nov 2026). A second tab
    // waits for the first to give the window back (45 s at most), then takes over what is owed to the candidate.
    // A tab whose application is over, or that is gone, holds nothing: a page that left while in front (the account step's
    // confirmation link opened in its tab) never gave the window back, and every later request waited the full 45 s (8 Nov 2026).
    const holds = async (id: number) => lanesOf(await getAp()).some((l) => l.tabId === id) && !!(await chrome.tabs.get(id).catch(() => null));
    const until = Date.now() + 45_000;
    while (front && front.tabId !== tab.id && Date.now() < until && (await holds(front.tabId))) await new Promise((r) => setTimeout(r, 250));
    const [was] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
    const owed = front && front.windowId === tab.windowId ? front.giveBack : undefined;
    const holders = front?.tabId === tab.id ? front.holders : new Set<string>();
    holders.add(holder);
    front = { tabId: tab.id, windowId: tab.windowId, giveBack: owed !== undefined ? owed : was?.id != null && was.id !== tab.id ? was.id : null, holders };
    await chrome.tabs.update(tab.id, { active: true });
    // A window off the screen is never drawn, in front or not: it is put back on its screen (place.ts). Only a window in
    // its normal state: a minimised, maximised or full-screen one is the candidate's to arrange.
    const win = await chrome.windows.get(tab.windowId).catch(() => null);
    // The window's own bounds, as Chrome knows them: a page in a tab that is not drawn reports its window as 0 x 0 at 0,0
    // (every bring-forward traced on 9 Nov 2026). The screen's work area still comes from the page.
    const at = place && win?.width && win.height ? { ...place, x: win.left ?? place.x, y: win.top ?? place.y, w: win.width, h: win.height } : place;
    const fit = at ? backOnScreen(at) : null;
    let moved: string | boolean = false;
    if (fit && win?.state === "normal") moved = await chrome.windows.update(tab.windowId, fit).then(() => true, (e) => String(e));
    // In front in its window and still not drawn: the window is behind another app's. Chrome's window comes to the front.
    // Not a minimised or full-screen window: those are the candidate's arrangement, as above.
    let raised: string | boolean = false;
    if (raise && (win?.state === "normal" || win?.state === "maximized")) raised = await chrome.windows.update(tab.windowId, { focused: true }).then(() => true, (e) => String(e));
    // Which window the page is in, where it is, and what was done: the trace a stop at Next is read against.
    void addTrace({ at: Date.now(), event: "front", url: tab.url, window: tab.windowId, state: win?.state, focused: win?.focused, bounds: win && [win.left, win.top, win.width, win.height], place, fit, moved, raise: !!raise, raised });
    if (raise && raised !== true) return false;
    return true;
  }
  if (!front || front.tabId !== tab.id) return true;
  // Another frame of this page still wants it shown (one whose application ended holds nothing).
  front.holders.delete(holder);
  for (const k of front.holders) if (!atWork(ap, k)) front.holders.delete(k);
  if (front.holders.size) return true;
  const back = front;
  front = null;
  const [now] = await chrome.tabs.query({ active: true, windowId: tab.windowId });
  // Give the window back only if nobody has moved on from Autopilot's tab in the meantime.
  if (back.giveBack != null && now?.id === tab.id) await chrome.tabs.update(back.giveBack, { active: true }).catch(() => {});
  return true;
}

/**
 * A page has spoken, so its application is still at work. Kept apart from the Autopilot state (the watchdog matches
 * it to each lane by tab and frame), so it can never write back a run that has just finished. Written at most every
 * few seconds for each page.
 */
const notedAt = new Map<string, number>();
async function noteActivity(sender?: chrome.runtime.MessageSender): Promise<void> {
  const tabId = sender?.tab?.id;
  if (tabId == null) return;
  const key = laneKey(tabId, sender?.frameId);
  if (Date.now() - (notedAt.get(key) ?? 0) < 5_000) return;
  notedAt.set(key, Date.now());
  const { apActive } = await chrome.storage.session.get("apActive").catch(() => ({ apActive: undefined }));
  const seen = { ...(apActive && typeof apActive === "object" && !("tabId" in apActive) ? apActive as Record<string, number> : {}), [key]: Date.now() };
  for (const [k, at] of Object.entries(seen)) if (Date.now() - at > RUN_HARD_LIMIT_MS) delete seen[k];
  await chrome.storage.session.set({ apActive: seen }).catch(() => {});
}

/**
 * Submit was pressed and the tab then went away or went quiet. The application may well have been
 * sent, so this is never reported as a failure (which invites trying again): the candidate checks.
 */
const pressedThenSilent = (url: string, what: string): AutopilotResult => ({ state: "needs_you", stop: "no_confirmation", url, reason: `Submit was pressed, but ${what}. Look for the employer's confirmation email before applying again.` });

chrome.tabs.onRemoved.addListener((tabId) => void serial(async () => {
  const ap = await getAp();
  if (!ap.running) return;
  // The Kestrel tab that was showing the applications: Autopilot stops with it, and what it was showing goes back in the queue.
  if (ap.host === tabId) {
    const rest = await apRequeue(ap, () => true, "the Kestrel tab was closed before the site confirmed it");
    await setAp({ ...rest, running: false, host: undefined, lanes: [], note: "Stopped: the Kestrel tab was closed" });
    await chrome.alarms.clear(WATCHDOG);
    await allowFrames(null);
    return;
  }
  const lane = lanesOf(ap).find((l) => !l.framed && l.tabId === tabId);
  if (lane) await apFinish(lane.run.id, lane.pressedAt ? pressedThenSilent(lane.run.url, "the tab was closed before the site confirmed it") : { state: "failed", reason: "The tab was closed before the application finished", url: lane.run.url }, false);
}));
/**
 * The Kestrel tab left its Autopilot page while applications were showing in its frames (they went with it): those go
 * back in the queue, and Autopilot carries on in tabs of their own until it is started from the page again. A reload of
 * the page itself shows the frames again and the applications carry on there.
 */
chrome.tabs.onUpdated.addListener((tabId, info) => {
  if (!info.url) return;
  void serial(async () => {
    const ap = await getAp();
    const auth = await getAuth();
    if (!ap.running || ap.host !== tabId || !auth || onAutopilotPage(info.url!, auth.apiBase)) return;
    await allowFrames(null);
    const rest = await apRequeue(ap, (l) => !!l.framed, "the Autopilot page was left before the site confirmed it");
    await setAp({ ...rest, host: undefined, note: "The Autopilot page was left: carrying on in tabs" });
    setTimeout(() => void serial(apFill), 1500);
  });
});

// ---- the job-site password ---------------------------------------------------------------------------
// Kept in this browser's extension storage and nowhere else: it is never sent to Kestrel's servers, and
// it is handed only to Kestrel's own script on an applicant system's page, for that page's sign-in form.

interface Secret {
  password: string;
  sites: Record<string, number>;
  /**
   * The candidate's older password, for accounts they made under it before Kestrel (17 Workday sites turned the job-site
   * password down, 8 Nov 2026), and the sites it got through on, where it then goes first. Kept, guarded and cleared with
   * the job-site password.
   */
  fallback?: string;
  fallbackSites?: Record<string, number>;
}
async function getSecret(): Promise<Secret | null> {
  const { account } = await chrome.storage.local.get("account");
  return (account as Secret | undefined) ?? null;
}
const accountStatus = (s: Secret | null): AccountStatus => ({ saved: !!s?.password, sites: Object.keys(s?.sites ?? {}).length, fallback: !!s?.fallback, fallbackSites: Object.keys(s?.fallbackSites ?? {}).length });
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

/** Any applicant system Kestrel knows, account or not: where a form emails a code at Submit (Greenhouse's security code). */
async function onKnownAts(sender?: chrome.runtime.MessageSender): Promise<string | null> {
  if (!sender?.tab || sender.id !== chrome.runtime.id) return null;
  try {
    const url = new URL(sender.url ?? sender.tab.url ?? "");
    const ats = detectAts(url);
    return ats.id !== "generic" && ATS.some((a) => a.id === ats.id && a.tier !== "blocked") ? url.hostname.toLowerCase() : null;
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
  const gmail = await mail.recent(req.since, auth?.apiBase, auth?.token, (req.window ?? 0) > 3_600_000);
  // The mailbox must be the one the application gives: anyone else's mail is no answer for this page.
  const boot = auth ? await bootstrap(auth).catch(() => null) : null;
  const applying = boot ? (boot.profile.account.email || boot.profile.basics.email).trim().toLowerCase() : "";
  // Beside Gmail, Kestrel's own code inbox: forwarded mail, and links or codes pushed through its API (lib/codes.ts).
  const read = mailSources(gmail, await codeInbox(auth, req.since, host), applying, {
    awaiting: AWAITING,
    mismatch: (email) => `Kestrel is connected to ${email}, but this application uses ${applying}. Connect that Gmail from the Kestrel toolbar button, or confirm the email yourself, then press Try again.`,
    failed: (message) => `${message} Until then, open the email yourself, then press Try again.`,
  });
  if (!read.ok) return { status: "off", reason: read.reason };
  // A message one tab has used is used: Autopilot's tabs follow each other a few seconds apart, and a code
  // taken at one site was offered again at the next (Oracle, 30 Oct 2026).
  const v = findVerification(read.messages, { host, since: req.since, used: [...req.used, ...(await taken()).map((t) => t.id)], names: req.names, want: req.want, window: req.window });
  if (v) await take(v.messageId);
  return v ? { status: "found", v } : { status: "waiting" };
}

/** Kestrel's own code inbox (api/ext/codes): forwarded mail, codes pushed through the API, and the mock stand-in's. */
async function codeInbox(auth: Awaited<ReturnType<typeof getAuth>>, since: number, host: string): Promise<CodeInbox> {
  if (!auth) return { live: false, messages: [] };
  const r = await api<CodeInbox>(auth, `/api/ext/codes?since=${since}&host=${encodeURIComponent(host)}`).catch(() => null);
  return r && Array.isArray(r.messages) ? { live: !!r.live, messages: r.messages } : { live: false, messages: [] };
}

/**
 * Messages any tab has used, for a code or a link: never used again, at any site (Oracle, 30 Oct 2026). Kept on disk,
 * not for the session: a reload of the extension emptied the list, and Workday activation links already opened were
 * opened again and turned down ("Invalid Token": Medtronic, DraftKings, 8 Nov 2026). Its links work once.
 */
async function taken(): Promise<Array<{ id: string; at: number }>> {
  const { mailTaken = [] } = (await chrome.storage.local.get("mailTaken").catch(() => ({}))) as { mailTaken?: Array<{ id: string; at: number }> };
  return mailTaken.filter((t) => Date.now() - t.at < 48 * 3600_000);
}
async function take(id: string): Promise<void> {
  await chrome.storage.local.set({ mailTaken: [...(await taken()), { id, at: Date.now() }].slice(-200) }).catch(() => {});
}

/**
 * getEmailOtp: the code this application's site has just emailed, by the rules of the owner's older extension
 * (engine/otp.ts: the employer must be named, only messages since the request, an hour's lifetime, each message
 * once), on top of Kestrel's own: only for an applicant-system page, only from the mailbox the application uses,
 * and never another Oracle site's code.
 */
async function getEmailOtp(req: Extract<Request, { type: "otp:get" }>, sender?: chrome.runtime.MessageSender): Promise<OtpResult> {
  // An account's code only on an account system's candidate pages; a form's code at Submit on any applicant system
  // Kestrel knows (Greenhouse is no account system, so its security code was always refused: LeoLabs, 8 Nov 2026).
  const host = (await onApplicantSystem(sender)) ?? (req.mailbox === "form" ? await onKnownAts(sender) : null);
  if (!host) return { otp: null, reason: AWAITING, seenMessageIds: [], off: true };
  const auth = await getAuth();
  const gmail = await mail.otpMessages(auth?.apiBase, auth?.token);
  const boot = auth ? await bootstrap(auth).catch(() => null) : null;
  // A form's own code goes to the email on the form; an account's code to the employer-account email (8 Nov 2026).
  const applying = boot ? (req.mailbox === "form" ? boot.profile.basics.email : boot.profile.account.email || boot.profile.basics.email).trim().toLowerCase() : "";
  // Beside Gmail, Kestrel's own code inbox: an SMS or mail service, a script or an orchestrator can hand it the code.
  const read = mailSources(gmail, await codeInbox(auth, req.baselineTimestamp || Date.now() - 3_600_000, host), applying, {
    awaiting: AWAITING,
    mismatch: (email) => `Kestrel is connected to ${email}, but this application uses ${applying}. Connect that Gmail from the Kestrel toolbar button, or type the code yourself.`,
    failed: (message) => `${message} Until then, open the email yourself and type the code.`,
  });
  if (!read.ok) return { otp: null, reason: read.reason, seenMessageIds: [], off: true };
  // An Oracle site's own sender ("ejko.fa.sender…") names it: its tenant counts as the employer's name, and
  // another tenant's message is never this site's.
  // A site on its own short name ("jpmc.fa.oraclecloud.com", no region) mails from a tenant its name does not show
  // ("eino.fa.sender…" for JPMC, 8 Nov 2026): there only the employer's name can say whose code it is.
  const oracle = /oraclecloud\.com$/i.test(host) && !/^[^.]+\.fa\.oraclecloud\.com$/i.test(host);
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
  // Oracle mails some employers' codes from its own address under the employer's name alone ("Goldman Sachs
  // Recruiting <GSRecruiting@oracle.com>", no link back), while the site calls itself "Candidate Experience Site -
  // Lateral": nothing matched (8 Nov 2026). Kestrel works one Oracle site at a time, so the one such message since
  // the code was asked for is this site's; its sender's name is the employer's.
  if (!pick.otp && /oraclecloud\.com$/i.test(host) && req.baselineTimestamp > 0) {
    const ignore = new Set(opts.ignoreMessageIds);
    const first = (c: { from: string }) => c.from.split("\n")[0];
    const relayed = candidates.filter((c) => /@oracle\.com>?\s*$/i.test(first(c)) && !ignore.has(c.id) && c.receivedAt >= req.baselineTimestamp - 60_000);
    if (relayed.length === 1) {
      const name = /^\s*"?([^"<]+?)"?\s*</.exec(first(relayed[0]))?.[1]?.trim();
      pick = pickOtp(relayed, { ...opts, companyHints: [name || "oracle.com"] });
    }
  }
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
    // Either password on its own: the other is kept. An empty older password removes it.
    const prev = await getSecret();
    const password = req.password || prev?.password;
    // The older password is a second one: never kept without the job-site password, nor as that same password again.
    if (!password) throw new ApiError("Save your job-site password first: the older one is only tried after it.");
    if (req.fallback && req.fallback === password) throw new ApiError("That is your job-site password: the older password has to be a different one.");
    const fallback = req.fallback === undefined ? prev?.fallback : req.fallback || undefined;
    const next: Secret = { password, sites: prev?.password === password ? prev.sites : {} };
    if (fallback && fallback !== password) Object.assign(next, { fallback, fallbackSites: prev?.fallback === fallback ? prev.fallbackSites ?? {} : {} });
    await chrome.storage.local.set({ account: next });
    return accountStatus(next);
  }
  if (req.type === "account:clear") { await chrome.storage.local.remove("account"); return accountStatus(null); }
  if (req.type === "account:secret") {
    const host = await onApplicantSystem(sender);
    const s = await getSecret();
    // The older password under the same guard: the content script types it into a sign-in form only (engine/account.ts).
    if (!host || !s?.password) return null;
    // A site the older password got into has an account, even after a new job-site password started the list of sites afresh.
    const fallbackFirst = !!s.fallback && !!s.fallbackSites?.[host];
    return { password: s.password, known: !!s.sites[host] || fallbackFirst, fallback: s.fallback, fallbackFirst };
  }
  // A sign-in often ends in a new page, so the script that tried it is gone before it can see how it went.
  // The attempt is noted per tab, and becomes "there is an account on this site" when that tab reaches a form.
  if (req.type === "account:forget") {
    const host = await onApplicantSystem(sender);
    const s = await getSecret();
    if (host && (s?.sites[host] || s?.fallbackSites?.[host])) {
      const sites = { ...s.sites }, fallbackSites = { ...s.fallbackSites };
      delete sites[host];
      delete fallbackSites[host];
      await chrome.storage.local.set({ account: { ...s, sites, fallbackSites } });
    }
    // An older-password sign-in this tab is waiting to see through was turned down: a form reached later says nothing about it.
    const tab = sender?.tab?.id;
    const { accountPending } = await chrome.storage.session.get("accountPending");
    const pending = (accountPending as Record<string, { host: string; fallback?: boolean }> | undefined) ?? {};
    if (tab != null && pending[tab]?.fallback) await chrome.storage.session.set({ accountPending: { ...pending, [tab]: { host: pending[tab].host } } });
    return null;
  }
  if (req.type === "account:known" || req.type === "account:through") {
    const host = await onApplicantSystem(sender);
    const tab = sender?.tab?.id;
    if (!host || tab == null) return null;
    const { accountPending } = await chrome.storage.session.get("accountPending");
    const pending = (accountPending as Record<string, { host: string; fallback?: boolean }> | undefined) ?? {};
    if (req.type === "account:known") {
      await chrome.storage.session.set({ accountPending: { ...pending, [tab]: { host, fallback: req.fallback || undefined } } });
    } else if (pending[tab]) {
      const s = await getSecret();
      const { host: at, fallback } = pending[tab];
      if (s) {
        // Which password got through is kept too: the older one goes first on this site next time; the job-site one puts it back second.
        const fallbackSites = { ...s.fallbackSites };
        if (fallback && s.fallback) fallbackSites[at] = Date.now();
        else delete fallbackSites[at];
        await chrome.storage.local.set({ account: { ...s, sites: { ...s.sites, [at]: Date.now() }, fallbackSites } });
      }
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
  if (req.type === "autopilot:status") return apStatus(await getAp());
  if (req.type === "autopilot:hello") return serial(async () => {
    const ap = await getAp();
    const lane = ap.running ? laneFor(ap, sender, { lane: req.lane }) : null;
    if (!lane) return null;
    // A frame's id is learnt here (and again after it moves to another page of the application).
    const frameId = lane.framed && (sender?.frameId ?? 0) > 0 && (req.lane || lane.frameId == null) ? sender!.frameId : lane.frameId;
    if (!lane.helloAt || frameId !== lane.frameId) await chrome.storage.session.set({ autopilot: withLane(ap, lane.run.id, { ...lane, frameId, helloAt: lane.helloAt ?? Date.now() }) });
    return { run: lane.run, settings: lane.settings, framed: lane.framed, attempt: lane.startedAt } satisfies AutopilotJob;
  });
  if (req.type === "autopilot:pressed") return serial(async () => {
    const ap = await getAp();
    const lane = laneFor(ap, sender, { runId: req.runId });
    if (lane && !lane.pressedAt) await chrome.storage.session.set({ autopilot: withLane(ap, lane.run.id, { ...lane, pressedAt: req.at }) });
    return null;
  });
  if (!auth) throw new ApiError("Connect the extension to your Kestrel account first", 401);

  switch (req.type) {
    case "autopilot:start": {
      // "here" only from Kestrel's own page (the bridge), which is the tab that will show the applications.
      const app = auth.apiBase;
      const host = req.here && sender?.tab?.id != null && (sender.url ?? "").startsWith(`${app}/`) ? sender.tab.id : undefined;
      return serial(async () => {
        const was = await getAp();
        if (was.running) return apStatus(was);
        const status = await setAp({ running: true, note: "Starting…", done: 0, host, lanes: [] });
        void serial(apFill);
        return status;
      });
    }
    case "autopilot:show": {
      // Only Kestrel's own page asks: the tab the current application is in comes forward, in its own window.
      const ap = await getAp();
      const lane = lanesOf(ap).find((l) => !l.framed && (!req.runId || l.run.id === req.runId));
      if (!lane || !(sender?.url ?? "").startsWith(`${auth.apiBase}/`)) return false;
      const tab = await chrome.tabs.update(lane.tabId, { active: true }).catch(() => null);
      if (tab?.windowId != null) await chrome.windows.update(tab.windowId, { focused: true }).catch(() => {});
      return !!tab;
    }
    case "autopilot:stop": {
      return serial(async () => {
        const ap = await getAp();
        // Put the applications under way back in the queue (or, once Submit was pressed, leave them to be checked); tabs are left as they are.
        await apRequeue(ap, () => true, "Autopilot was stopped before the site confirmed it");
        await chrome.alarms.clear(WATCHDOG);
        await allowFrames(null);
        return setAp({ running: false, note: "Stopped", done: ap.done, lanes: [] });
      });
    }
    case "autopilot:result": {
      return serial(async () => {
        const ap = await getAp();
        const lane = laneFor(ap, sender, { runId: req.runId });
        if (!lane) return null;
        await apFinish(lane.run.id, req.payload, req.payload.state === "submitted" || req.payload.state === "failed" || req.payload.state === "skipped");
        return null;
      });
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
    void addTrace(req.entry);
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
    void bringForward(req.on, sender, req.place, req.raise).then((ok) => sendResponse({ ok: true, data: ok }), () => sendResponse({ ok: true, data: false }));
    return true;
  }
  handle(req, sender)
    .then((data) => sendResponse({ ok: true, data }))
    .catch((e) => sendResponse({ ok: false, error: e instanceof Error ? e.message : String(e), status: e instanceof ApiError ? e.status : undefined }));
  return true; // async response
});

/**
 * The extension was updated (or reloaded) while Autopilot was working through a queue the candidate started: carry on
 * rather than stop. The application under way starts again from the top, unless Submit had already been pressed (then
 * it is left for the candidate to check). Only right after an update, and only for a run seen in the last ten minutes:
 * a browser started later does not wake an old run.
 */
async function resumeAfterUpdate(): Promise<void> {
  const { apResume } = await chrome.storage.local.get("apResume");
  await chrome.storage.local.remove("apResume");
  const saved = apResume as { ap: Ap; at: number } | undefined;
  const auth = await getAuth();
  if (!saved?.ap.running || Date.now() - saved.at > 10 * 60_000 || !auth) return;
  const { ap } = saved;
  for (const lane of lanesOf(ap)) {
    const back = lane.pressedAt ? pressedThenSilent(lane.run.url, "Kestrel was updated before the site confirmed it") : { state: "queued", reason: "" };
    await api(auth, `/api/ext/autopilot/${lane.run.id}`, { method: "POST", body: JSON.stringify(back) }).catch(() => {});
    // Its own tab's script went with the update: that tab would only sit there half filled while the run starts again.
    if (!lane.framed && !lane.pressedAt) await chrome.tabs.remove(lane.tabId).catch(() => {});
  }
  // The Kestrel page's bridge went with the update too: reload it, so it can show the next applications.
  if (ap.host != null) await chrome.tabs.reload(ap.host).catch(() => {});
  await setAp({ ...ap, lanes: [], current: undefined, note: "Carrying on after an update to Kestrel…" });
  await chrome.alarms.create(WATCHDOG, { periodInMinutes: 0.5 });
  setTimeout(() => void serial(apFill), 5000);
}

chrome.runtime.onInstalled.addListener((details) => {
  void ensureSchedule();
  if (details.reason === "update") void serial(resumeAfterUpdate);
  if (details.reason === "install") void chrome.tabs.create({ url: `${__DEFAULT_APP_ORIGIN__}/app/extension?installed=1` });
});
