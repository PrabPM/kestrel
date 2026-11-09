import { MEMORY_AUTO, bestMemoryMatch, normText, ownerOnly, type AgentAction, type AgentActionResult, type AgentField, type AgentObservation } from "@kestrel/shared";
import { applyAnswer, applyAnswers, collectAnswers, currentStep, detectAts, detectGate, extractJobMeta, laterAddressLine, runAutofill, type Bridge, type FillReport, type ReportItem } from "../engine";
import { setTracer, type DriverNote, type WriteResult } from "../engine/drivers";
import { ID_ATTR, UI_ATTR, click, deepQueryAll, isHidden, setText, setWait, settle, sleep, waitFor } from "../engine/dom";
import { advanceLabel, findAdvanceButton, switchedOff } from "../engine/advance";
import { refusedLabels, refusedWith } from "../engine/workday";
import { CONFIRMATION, confirmationShowing, hcaptchaBox, type ConfirmOptions, type Press } from "../engine/submit";
import { discoverFields } from "../engine/discover";
import { INVALID_OTP_PATTERN, clearOtpFields, fillOtp, findOtpSubmitButton, findVisibleOtpField, getOtpCompanyHints, hasInvalidOtpText, otpPromptShowing } from "../engine/otp-page";
import { findApplyControl, knownApplyControl, pressMark } from "../engine/open";
import { awaitFrames, hearBusy, sayBusy } from "../engine/frames";
import { candidateHome, workdayAsksRefresh, workdayDateToType } from "../engine/workday";
import { framesAtWork, icimsShell } from "../engine/sites";
import { AWAITING, EXISTED, NEITHER, REDRAWN, VERIFY_FIRST, accountStep, enterCode, isCandidatePage, onExisted, readAccountPage, type AccountPage, type StepOptions } from "../engine/account";
import { safeVerificationLink } from "../engine/mail";
import { companyExcluder } from "@kestrel/shared";
import { GAVE_UP, NOT_HERE, SPENT, UNREADABLE, backFromSpentLink, resendDue } from "../engine/account";
import { aimLink } from "../engine/mail";
import { send, type AutopilotJob, type AutopilotResult, type AutopilotStop, type FormCapture } from "../messages";
import { placeOf } from "../place";
import { Panel, type PanelState } from "./panel";
import { NOT_DRAWN, inFront, pressNext, untilDrawn, type Front } from "./front";

/**
 * Content script: finds an application form in this frame, shows the Kestrel
 * panel, and runs the engine when the user asks.
 *
 * In normal use it only fills; the candidate presses Next and Submit. The one
 * exception is Autopilot, which the candidate starts explicitly from the web
 * app: there this script also advances the form and, if their rules allow it,
 * submits — see `autopilot()` below.
 */

declare global { interface Window { __kestrelContent?: boolean } }

const STATUS_ATTR = "data-kestrel-status";
const SUBMIT_TEXT = /^(submit( application| your application)?|send application|apply( now)?|finish|complete application)$/i;
/** A confirmation page has no application form left on it: a page that still shows empty fields has not sent anything (Rippling, UAT 30 Oct 2026). */
const formGone = () => document.querySelectorAll("input[type='text'], input[type='email'], input[type='tel'], textarea").length < 3;

/**
 * Autopilot opens applications in tabs behind the candidate's own, and Chrome throttles a background tab's
 * timers: at most once a second, then once a minute after five minutes. A multi-step form waits hundreds of
 * times between keystrokes and lists, so there it would crawl past Autopilot's limit. While this tab is hidden
 * the engine keeps time through the service worker, whose timers are not throttled.
 */
const pageWait = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
setWait((ms) => {
  if (document.visibilityState !== "hidden") return pageWait(ms);
  return new Promise<void>((resolve) => {
    try {
      chrome.runtime.sendMessage({ type: "wait", ms }, () => { void chrome.runtime.lastError; resolve(); });
    } catch { void pageWait(ms).then(resolve); } // the extension was reloaded: fall back to the page's timer
  });
});

function bridge(): Bridge {
  let seq = 0;
  const ask = (op: string, uid: string, extra: Record<string, string>) =>
    new Promise<{ ok: boolean; data?: unknown }>((resolve) => {
      const id = `r${Date.now()}_${++seq}`;
      const onRes = (ev: Event) => {
        try {
          const res = JSON.parse((ev as CustomEvent<string>).detail) as { id: string; ok: boolean; data?: unknown };
          if (res.id !== id) return;
          done(res);
        } catch { /* not ours */ }
      };
      const done = (r: { ok: boolean; data?: unknown }) => { document.removeEventListener("kestrel:res", onRes); resolve(r); };
      void sleep(400).then(() => done({ ok: false })); // no page-world helper in this frame (a later answer is ignored)
      document.addEventListener("kestrel:res", onRes);
      document.dispatchEvent(new CustomEvent("kestrel:req", { detail: JSON.stringify({ id, op, uid, ...extra }) }));
    });
  const call = async (op: string, uid: string, extra: Record<string, string>) => (await ask(op, uid, extra)).ok;
  return {
    reactSet: (uid, value) => call("set", uid, { value }),
    reactKey: (uid, key, value) => call("key", uid, { key, value }),
    reactFiles: (uid) => call("files", uid, {}),
    reactItems: async (uid) => { const r = await ask("items", uid, {}); return r.ok && Array.isArray(r.data) ? (r.data as string[]) : null; },
    reactPick: (uid, text) => call("pick", uid, { value: text }),
  };
}

/**
 * Is there an application form in this frame? Read-only on purpose: this runs while server-rendered
 * pages are still hydrating, and touching their DOM then (even adding an attribute) makes React and
 * Remix apps throw away the page and re-render it.
 */
function looksLikeApplication(): boolean {
  // The employer's page around iCIMS's frame: the frame holds the application, whatever forms this page has (engine/sites.ts).
  if (icimsShell(document)) return false;
  const controls = deepQueryAll<HTMLInputElement>(document, "input:not([type='hidden']):not([type='submit']):not([type='button']):not([type='search']), textarea, select").filter((c) => !c.closest(`[${UI_ATTR}]`));
  // iCIMS's steps after the profile (screening questions, EEO) ask for no name or email: on one of its postings' pages, a
  // form with its own way on (Next, Submit) is the application's next step, which a reloaded frame must pick up again.
  if (/(^|\.)icims\.com$/.test(location.hostname) && /^\/jobs\/\d+\//.test(location.pathname) && controls.length >= 1 && findAdvanceButton(document)) return true;
  if (controls.length < 3) return false;
  if (controls.some((c) => c.type === "file")) return true;
  const hay = controls.map((c) => `${c.name} ${c.id} ${c.type} ${c.getAttribute("autocomplete") || ""} ${c.getAttribute("aria-label") || ""} ${c.placeholder || ""}`).join(" | ").toLowerCase();
  const labels = Array.from(document.querySelectorAll("label")).slice(0, 120).map((l) => l.textContent || "").join(" | ").toLowerCase();
  return /first.?name|full.?name|legal name|\bname\b|e-?mail|resume|\bcv\b/.test(`${hay} | ${labels}`);
}

function main() {
  /** The run a frame on Kestrel's Autopilot page was opened for: the page names each frame "kestrel-run:<runId>". */
  const laneName = () => { try { return window !== window.top && window.name.startsWith("kestrel-run:") ? window.name : undefined; } catch { return undefined; } };
  if (window.__kestrelContent) return;
  window.__kestrelContent = true;

  const ats = detectAts(location, document);
  // Which wizard step is on screen (Workday, Dayforce, Jobvite…); null on single-page forms.
  const stepNow = () => currentStep(document, ats.id);
  /** Developer flag (session storage "kestrel:observe" = "1"): look at an employer's account pages without Kestrel signing in. */
  const observing = () => { try { return sessionStorage.getItem("kestrel:observe") === "1"; } catch { return false; } };
  const state: PanelState = {
    open: false, phase: "loading", ats, job: extractJobMeta(document, ats), step: stepNow(),
    drafting: false, continuous: sessionStorage.getItem("kestrel:continuous") !== "0", advance: sessionStorage.getItem("kestrel:advance") !== "0", logged: "",
  };
  let panel: Panel | null = null;
  let resume: File | null | undefined; // undefined = not fetched yet
  const acceptedAi = new Set<string>();
  const br = bridge();
  /**
   * Whose an answer being saved is: the agent's (ai_accepted) when it wrote it here, or when the filler entered it from an
   * answer the agent wrote earlier and it is unchanged; otherwise the candidate's. Saved as "user", an AI answer reused once
   * would become the candidate's own words, which the agent may then repeat for questions only the candidate answers.
   */
  const sourceOf = (question: string, uid: string, answer: string): "user" | "ai_accepted" => {
    if (acceptedAi.has(uid)) return "ai_accepted";
    // Whatever the filler's report says of the field now (a second fill reports it "kept"), the saved answer it matches.
    const hit = state.boot?.answers.length ? bestMemoryMatch(question, state.job.company, state.boot.answers, companyAliases()) : null;
    return hit && hit.score >= MEMORY_AUTO && hit.item.source === "ai_accepted" && normText(hit.item.answer) === normText(answer) ? "ai_accepted" : "user";
  };

  const paint = () => panel?.render(state);
  const set = (patch: Partial<PanelState>) => { Object.assign(state, patch); paint(); };

  // Supervised test runs (e2e/supervised.ts) switch this on: every report, and what each unanswered
  // dropdown offered, is kept in this tab's session storage for the test to read. Off in normal use.
  // A developer copy can also keep the trace in the extension (devTrace, switched on from the Kestrel app), so
  // what an Autopilot tab did can be read after it has finished.
  let TRACE = sessionStorage.getItem("kestrel:debug") === "1";
  let relay = false;
  const notes: DriverNote[] = [];
  if (TRACE) setTracer((n) => { notes.push(n); });
  void chrome.storage.local.get("devTrace").then((v) => {
    if (!v.devTrace) return;
    relay = true;
    if (!TRACE) { TRACE = true; setTracer((n) => { notes.push(n); }); }
  }).catch(() => { /* no storage: no relay */ });
  function record(entry: Record<string, unknown>) {
    if (!TRACE) return;
    if (relay) void send({ type: "trace:add", entry: { at: Date.now(), url: location.href.split("?")[0], visible: document.visibilityState, ...entry, notes: notes.slice(-12).map((n) => n.reason) } });
    try {
      const log = JSON.parse(sessionStorage.getItem("kestrel:log") || "[]") as unknown[];
      log.push({ at: Date.now(), url: location.href.split("?")[0], ...entry, notes: notes.splice(0) });
      sessionStorage.setItem("kestrel:log", JSON.stringify(log.slice(-40)));
    } catch { /* storage full or blocked: the run goes on without the trace */ }
  }
  const brief = (report: FillReport) => ({
    step: report.step, stats: report.stats,
    items: report.items.map((i) => ({ label: i.label, status: i.status, key: i.key, kind: i.kind, required: i.required, value: i.value, suggestion: i.suggestion, reason: i.reason, options: i.options?.slice(0, 40) })),
  });

  function mark(item: ReportItem) {
    const el = deepQueryAll(document, `[${ID_ATTR}="${item.uid}"]`)[0];
    if (el) el.setAttribute(STATUS_ATTR, item.status);
  }

  async function load(): Promise<boolean> {
    const s = await send({ type: "status" });
    if (!s.ok || !s.data.connected) { set({ phase: "disconnected", error: s.ok ? undefined : s.error }); return false; }
    const b = await send({ type: "bootstrap" });
    if (!b.ok) { set({ phase: b.status === 401 ? "disconnected" : "error", error: b.error }); return false; }
    state.boot = b.data;
    return true;
  }

  async function getResume(): Promise<File | null> {
    if (resume) return resume;
    // A failed or slow fetch (a busy server) is not "no resume": nothing is remembered, so the next fill asks again.
    if (!state.boot?.resume) return null;
    let r = await send({ type: "resume" });
    if (!r.ok || !r.data) { await sleep(1500); r = await send({ type: "resume" }); }
    if (!r.ok || !r.data) return null;
    const bytes = Uint8Array.from(atob(r.data.base64), (c) => c.charCodeAt(0));
    return (resume = new File([bytes], r.data.filename, { type: r.data.mime }));
  }

  /** The employer Autopilot is applying to, as its queue names it: the surest name there is. */
  let apCompany = "";
  /**
   * The employer's other names, beside the one the page gives first: the queue's, and the rest the page shows. Answers the
   * candidate saved under any of them are this employer's (Evercommerce's two essays were left unused because the page
   * calls it "EverCommerce Solutions Inc.", 8 Nov 2026).
   */
  const companyAliases = () => [apCompany, ...(state.job.aliases ?? [])].filter((c, i, all) => c && c.toLowerCase() !== state.job.company.toLowerCase() && all.indexOf(c) === i);
  /** Fields the site refused on the last press, to be entered afresh on the next fill (see refusedFields). */
  let redo: string[] = [];
  async function fill(asked = false) {
    if (state.phase === "filling") return;
    // Pressed by the candidate (after correcting a password, say): an earlier attempt at the sign-in no longer counts.
    if (asked) { try { sessionStorage.removeItem(TRIED); } catch { /* storage blocked */ } }
    set({ phase: "filling", error: undefined, notice: undefined });
    if (!(await load())) return;
    const startedOn = stepNow();
    try {
      state.job = extractJobMeta(document, ats);
      const report = await runAutofill({
        doc: document, profile: state.boot!.profile, answers: state.boot!.answers, company: state.job.company, companyAliases: companyAliases(), jobLocation: state.job.location,
        resume: await getResume(), bridge: br, onItem: mark, redo: redo.length ? redo : undefined,
      });
      redo = [];
      // A sign-in page, a notice to accept, an inline account password: the candidate's to deal with. Say so
      // next to the report (which is empty when the whole page is such a step).
      const gate = detectGate(document, ats.id);
      set({ phase: "done", report, step: report.step, gate: gate?.message });
      if (ats.id === "workday" || report.step) { sessionStorage.setItem("kestrel:continuous", state.continuous ? "1" : "0"); }
      record({ event: "fill", gate: gate?.kind, ...brief(report) });
      // The candidate pressed Next while this step was still being filled: the step now on screen is the one to fill.
      if (state.continuous && !apActive && startedOn && stepNow() && stepNow() !== startedOn) {
        set({ step: stepNow(), report: undefined, phase: "ready" });
        setTimeout(() => void fill(), 500);
        return;
      }
      // The employer's own account page: with the candidate's leave, Kestrel creates the account or signs in,
      // and fills the form that follows. (Autopilot does this itself, in its own order.)
      if (gate && !apActive && !passing && state.boot!.profile.account.signIn === "yes") {
        if (gate.kind === "password") { await inlinePasswords(); set({ gate: undefined }); }
        else {
          const why = await passGate();
          set({ gate: why ?? undefined });
          if (!why && document.contains(document.body)) {
            // The form after an account page draws in parts (Workday's My Information): filled at once, only its
            // first box was there, and Next was pressed on the rest (WK, 30 Oct 2026). Wait for it to be still.
            await waitFor(() => looksLikeApplication() && !detectGate(document, ats.id), 15_000, 300);
            await settle(document, 800, 6000);
            return void fill();
          }
          return;
        }
      }
      void moveOn();
    } catch (e) {
      set({ phase: "error", error: e instanceof Error ? e.message : String(e) });
    }
  }

  /**
   * On a form with several steps, press its Next / Save and Continue once a step has nothing left for
   * the candidate, so they are not clicking through pages Kestrel has already completed. It stops at
   * the first step that needs them, and it never presses Submit: the last page is theirs to read.
   */
  let advancedFrom: string | null = null;
  let refilledOn: string | null = null;
  async function moveOn() {
    if (!state.advance || apActive || !state.report || !state.step) return;
    const from = state.step;
    if (advancedFrom === from) return; // once per step: if it did not move, the candidate takes it from here
    // The step has grown since it was filled (still drawing when the fill began): fill it again before going on.
    if (refilledOn !== from && discoverFields(document).length - state.report.items.length >= 3) {
      refilledOn = from;
      record({ event: "refill", step: from, had: state.report.items.length });
      await settle(document, 600, 4000);
      return void fill();
    }
    const waiting = state.report.items.filter((i) => i.status === "failed" || (i.required && i.status !== "filled" && i.status !== "kept"));
    if (waiting.length) { set({ notice: `Stopped on this step: ${waiting.length} required ${waiting.length === 1 ? "answer is" : "answers are"} yours to give. Kestrel carries on when you press Next.` }); record({ event: "waiting", step: from, labels: waiting.map((w) => w.label) }); return; }
    if (detectGate(document, ats.id) || captcha()) return;
    const btn = advanceButton();
    if (!btn || btn.kind !== "next" || btn.disabled) { record({ event: "last-step", step: from, button: btn?.kind ?? null }); return; }
    advancedFrom = from;
    click(btn.el);
    // The step changing is the answer; an error message only matters if it has not.
    await waitFor(() => stepNow() !== from || !!formErrors(), 15_000, 300);
    if (stepNow() === from) await waitFor(() => stepNow() !== from, 4000, 300);
    const errors = stepNow() === from ? formErrors() : "";
    record({ event: "advance", step: from, to: stepNow(), moved: stepNow() !== from, errors });
    if (stepNow() === from) set({ notice: errors ? `This step would not save: ${errors}` : "Next was pressed but the form stayed on this step. Check it and press Next yourself." });
  }

  /**
   * skip: fields the agent left for the candidate (its leave is a decision, not a gap to fill). coverLetters: false in
   * Autopilot, where a cover letter is the candidate's to write or attach (owner, 9 Nov 2026).
   */
  async function draft(opts: { skip?: ReadonlySet<string>; coverLetters?: boolean } = {}) {
    if (!state.report || state.drafting) return;
    // The step the drafts are for: on a wizard the page can move on while they are written (Workday's Next),
    // and the report is cleared then. Late drafts are for a step that is gone, so they are dropped.
    const report = state.report;
    // Employer questions, and a cover letter asked for as text (one attached as a file is the candidate's own document).
    // Nothing only the candidate answers: not the always-theirs (proficiency, debarment…), and not what the record does not
    // settle (a bond refused, past pay, accommodation): the agent is never asked those, so it never leaves them, and the
    // drafter (told to answer everything, for the owner) would otherwise write them and Autopilot submit its guesses.
    const own = (i: ReportItem) => ownerOnly(i.label, { company: state.job.company, languages: state.boot?.profile.extras.languages, options: i.options });
    const targets = state.report.items.filter((i) => i.status === "unanswered" && (i.key === "custom" || (opts.coverLetters !== false && i.key === "cover_letter" && (i.kind === "textarea" || i.kind === "text"))) && !i.sensitive && i.kind !== "checkbox_group" && i.kind !== "file" && !opts.skip?.has(i.uid) && !own(i) && !(!i.required && laterAddressLine(i.label)));
    if (!targets.length) return;
    set({ drafting: true, error: undefined });
    const res = await send({
      type: "draft",
      payload: {
        job: { title: state.job.title, company: state.job.company, description: state.job.description, url: state.job.url },
        questions: targets.map((i) => ({ id: i.uid, label: i.label, kind: i.options?.length ? "choice" as const : "text" as const, options: i.options, maxLength: i.maxLength ?? undefined })),
      },
    });
    if (!res.ok) { set({ drafting: false, error: res.error }); return; }
    if (state.report !== report) { set({ drafting: false }); return; }
    for (const d of res.data.drafts) {
      const item = report.items.find((i) => i.uid === d.id);
      if (!item) continue;
      if (d.grounded && d.answer) Object.assign(item, { status: "suggested", suggestion: d.answer, source: "ai", reason: d.note });
      else item.reason = d.note || "Your profile does not cover this — answer it yourself";
    }
    if (state.boot) state.boot.ai.draftsLeft = res.data.draftsLeft;
    retally();
    set({ drafting: false });
  }

  function retally() {
    if (!state.report) return;
    const s = { total: state.report.items.length, filled: 0, kept: 0, needsYou: 0, suggested: 0, unanswered: 0, failed: 0 };
    for (const i of state.report.items) {
      if (i.status === "filled") s.filled++; else if (i.status === "kept") s.kept++; else if (i.status === "needs_you") s.needsYou++;
      else if (i.status === "suggested") s.suggested++; else if (i.status === "unanswered") s.unanswered++; else s.failed++;
    }
    state.report.stats = s;
  }

  async function insert(uid: string, text: string) {
    const item = state.report?.items.find((i) => i.uid === uid);
    if (!item) return;
    const r = await applyAnswer(document, uid, text, br);
    if (r.ok) {
      if (item.source === "ai") acceptedAi.add(uid);
      Object.assign(item, { status: "filled", value: r.shown, reason: undefined });
    } else Object.assign(item, { reason: r.reason });
    mark(item);
    retally();
    paint();
    reveal(uid);
  }

  function dismiss(uid: string) {
    const item = state.report?.items.find((i) => i.uid === uid);
    if (!item) return;
    Object.assign(item, { status: "unanswered", suggestion: undefined, reason: "Dismissed" });
    retally();
    paint();
  }

  function reveal(uid: string) {
    const el = deepQueryAll(document, `[${ID_ATTR}="${uid}"]`)[0];
    if (!el) return;
    el.scrollIntoView({ block: "center", behavior: "smooth" });
    el.setAttribute("data-kestrel-flash", "");
    setTimeout(() => el.removeAttribute("data-kestrel-flash"), 1600);
  }

  /** Persist what the candidate actually submitted so the next form can reuse it. */
  async function remember() {
    if (!state.report) return;
    const items = collectAnswers(document, state.report).map(({ uid, ...a }) => ({ ...a, source: sourceOf(a.question, uid, a.answer) }));
    if (items.length) await send({ type: "saveAnswers", payload: { company: state.job.company, items } });
  }

  async function log(status: "saved" | "applied") {
    if (status === "applied") await remember();
    const r = await send({
      type: "logApplication",
      payload: { url: location.href, title: state.job.title || document.title, company: state.job.company, location: state.job.location, ats: ats.id, status, stats: state.report?.stats },
    });
    set(r.ok ? { logged: status, notice: status === "applied" ? "Logged to your tracker." : "Saved to your tracker." } : { error: r.error });
  }

  // ---- the employer's own account ----------------------------------------------

  const TRIED = "kestrel:acct";

  // ---- the email that confirms the address ---------------------------------------------------------
  const MAIL_SINCE = "kestrel:mailSince";
  const MAIL_USED = "kestrel:mailUsed";
  const recall = (k: string) => { try { return sessionStorage.getItem(k); } catch { return null; } };
  const keep = (k: string, v: string) => { try { sessionStorage.setItem(k, v); } catch { /* storage blocked: then every message is new */ } };
  const mailUsed = (): string[] => { try { return JSON.parse(recall(MAIL_USED) || "[]") as string[]; } catch { return []; } };
  /** How long to wait for the message to arrive. Most come within a minute. */
  const MAIL_WAIT_MS = Number(recall("kestrel:mailWait")) || 150_000;
  /** This tab has asked the site to send its confirmation email again: once is enough. */
  const MAIL_RESENT = "kestrel:mailResent";
  /** The page that asked for the emailed link this tab opened, and whether the tab has gone back to it after the link was turned down. */
  const LINK_FROM = "kestrel:linkFrom";
  const LINK_BACK = "kestrel:linkBack";

  // ---- an emailed one-time code: the owner's older extension's rules (engine/otp.ts, engine/otp-page.ts) ----------
  const OTP_POLL_MS = 4_000;
  const OTP_POLLS = 12;
  /**
   * An account's code may take its time: ADI's arrived 15 s after a 48 s wait gave up (8 Nov 2026), and Oracle's
   * codes last ten minutes. A form's code at Submit (Greenhouse) comes within seconds.
   */
  const OTP_ACCOUNT_POLLS = 40;
  const OTP_BLOCK = "kestrel:otpBlocked";
  const OTP_ASKED = "kestrel:otpAsked";
  const normCode = (c: string) => c.replace(/[\s-]+/g, "").toLowerCase();
  /** Page words that name no one ("Confirm your identity", "Careers"): as a company name they would match every code email. */
  const GENERIC_HINT = /^(confirm|verify|verification|identity|your|the|an?|email|e-mail|code|security|enter|submit|apply|application|applications|job|jobs|careers?|home|sign|in|up|account|create|candidate|portal|search|for|to|of|and|my|information|experience|review|thank|you|welcome|step|page|back|next|continue|opportunities|join|our|team|talent|community|open|positions?|roles?|now|here|privacy|policy|terms|cookie|settings|menu|english)$/i;
  /** The employer's names: the queue's first, then what the page says (title, og:title, logo, "application to X"). */
  function otpHints(): string[] {
    const meta = extractJobMeta(document, ats);
    const board = /(greenhouse\.io|lever\.co|ashbyhq\.com|smartrecruiters\.com|workable\.com)$/i.test(location.hostname)
      ? location.pathname.split("/").filter(Boolean).find((p) => !/^(jobs?|embed|job_app|en-us|en|v\d|careers?|apply|application)$/i.test(p) && !/^\d+$/.test(p)) ?? "" : "";
    const tenant = ats.id === "workday" ? location.hostname.split(".")[0] : "";
    const page = getOtpCompanyHints(document).filter((h) => !h.split(/[^A-Za-z0-9]+/).filter(Boolean).every((w) => GENERIC_HINT.test(w)));
    const out: string[] = [];
    for (const h of [apCompany, state.job.company, meta.company, tenant, board, ...page]) if (h && h.trim().length >= 2 && !out.some((o) => o.toLowerCase() === h.trim().toLowerCase())) out.push(h.trim());
    return out.slice(0, 10);
  }
  /** Emails and codes this page has turned down: never offered here again. */
  function otpBlocked(): { ids: string[]; codes: string[] } {
    try { const b = JSON.parse(recall(OTP_BLOCK) || "{}") as { ids?: string[]; codes?: string[] }; return { ids: b.ids ?? [], codes: b.codes ?? [] }; } catch { return { ids: [], codes: [] }; }
  }
  function blockOtp(messageId: string, code: string): void {
    const b = otpBlocked();
    keep(OTP_BLOCK, JSON.stringify({ ids: [...b.ids, messageId], codes: [...b.codes, normCode(code)] }));
  }
  type OtpGot = { otp: string; messageId: string } | { otp: null; reason: string; off?: boolean; passed?: boolean };
  /** Oracle Recruiting's application ("…/apply/section/N"): past the code step, whatever its old code boxes still show. */
  const onOracleForm = () => ats.id === "oracle" && /\/apply\/section\//.test(location.pathname);
  /**
   * The page has gone past its code step on its own: the code was taken (typed by the candidate, or Oracle
   * remembering this browser), so there is nothing left to wait for. Emerson's form was on screen while Kestrel
   * waited three minutes for a second code and then stopped (8 Nov 2026).
   */
  const pastCode = () => onOracleForm() || (!otpPromptShowing(document) && readAccountPage(document, ats.id)?.mode !== "code" && !findVisibleOtpField(document));
  /**
   * Asks Gmail for the code every 4 s: 12 times (about 48 s) for a form's code, 40 (under 3 min) for an account's. Only messages since `since` count
   * (the moment the site was asked); a message read once is not read again; a code this page turned down is skipped.
   */
  async function pollOtp(since: number, mailbox: "form" | "account" = "account"): Promise<OtpGot> {
    const hints = otpHints();
    if (!hints.length) return { otp: null, reason: "Kestrel could not tell which employer this code is for, so it did not read your mail." };
    const blocked = otpBlocked();
    const skip = [...blocked.ids, ...mailUsed()];
    let reason = "No code email for this application has arrived yet.";
    // A message is read once: later rounds skip it, so their "nothing found" must not hide why it was turned down.
    let told = false;
    const polls = mailbox === "account" ? OTP_ACCOUNT_POLLS : OTP_POLLS;
    // Seen past the code step on two looks in a row (a page redrawing can hide its boxes for a moment).
    let past = 0;
    for (let attempt = 1; attempt <= polls; attempt++) {
      if (attempt > 1) await sleep(OTP_POLL_MS);
      // (An account's code only: a code asked for at Submit is the candidate's to enter, from the panel.)
      past = mailbox === "account" && pastCode() ? past + 1 : 0;
      if (past >= 2 || (past && onOracleForm())) return { otp: null, reason: "", passed: true };
      set({ notice: `Waiting for the code (your Gmail, and Kestrel’s code inbox)… (${attempt}/${polls})` });
      const r = await send({ type: "otp:get", companyHints: hints, ignoreMessageIds: skip, baselineTimestamp: since, mailbox });
      if (!r.ok) return { otp: null, reason: r.error };
      const d = r.data;
      for (const id of d.seenMessageIds) if (!skip.includes(id)) skip.push(id);
      if (d.otp === null) {
        if (d.off) return { otp: null, reason: d.reason, off: true };
        if (!told) reason = /^Found \d/.test(d.reason) ? `${d.reason.replace(/\.$/, "")} (looked for: ${hints.slice(0, 4).join(", ")}).` : d.reason;
        told ||= /^Found \d/.test(d.reason);
        continue;
      }
      if (blocked.codes.includes(normCode(d.otp))) continue;
      keep(MAIL_USED, JSON.stringify([...mailUsed(), d.messageId]));
      return { otp: d.otp, messageId: d.messageId };
    }
    return { otp: null, reason };
  }
  /** The code into the page's box(es), then the page's own button; then whether the page took it. */
  async function enterOtp(code: string, page?: AccountPage | null): Promise<"taken" | "rejected" | string> {
    const invalidBefore = hasInvalidOtpText(document);
    const now = page && page.code?.every((b) => b.isConnected) ? page : readAccountPage(document, ats.id);
    const errorBefore = now?.mode === "code" ? now.error : "";
    if (now && now.mode === "code") {
      const e = await enterCode(now, code);
      if (!e.ok) return e.reason;
    } else {
      const box = findVisibleOtpField(document);
      if (!box || !(await fillOtp(document, code, box))) return "The code box did not keep the code. Type it yourself.";
      // Many pages switch their button on only once the code is complete.
      let btn: HTMLElement | null = null;
      for (let i = 0; i < 12 && !(btn = findOtpSubmitButton(document, box)); i++) await sleep(300);
      if (btn) click(btn);
    }
    // A notice already on the page ("if your code has expired, ask for another") is not an answer: only a new one is,
    // or a new error on the account page's code form (Oracle: "The code is not valid.").
    const answer = (): "taken" | "rejected" | null => {
      // On Oracle's form the old code boxes can stay in the page: the form being there is the answer.
      if (onOracleForm()) return "taken";
      const acct = readAccountPage(document, ats.id);
      if ((!invalidBefore && hasInvalidOtpText(document)) || INVALID_OTP_PATTERN.test(acct?.error ?? "") || (acct?.mode === "code" && !!acct.error && acct.error !== errorBefore)) return "rejected";
      return !otpPromptShowing(document) && acct?.mode !== "code" ? "taken" : null;
    };
    await waitFor(() => answer() !== null, 20_000, 300);
    return answer() ?? "The site did not move on after the code was entered. Check this tab, then press Try again.";
  }
  /**
   * The emailed code, from Gmail into the page. A code the page turns down is blocked (its message and the code
   * itself), the boxes are cleared and a newer email is awaited: twice at most. Null once through; otherwise why not.
   */
  async function codeByMail(since: number, page?: AccountPage | null): Promise<string | null> {
    for (let round = 0; round < 3; round++) {
      const got = await pollOtp(since);
      if (got.otp === null && got.passed) { record({ event: "mail", kind: "code_not_needed" }); set({ notice: undefined }); return null; }
      if (got.otp === null) return got.off ? got.reason : `${got.reason.replace(/\.?$/, ".")} Type the code yourself, then press Try again.`;
      record({ event: "mail", kind: "code" });
      const r = await enterOtp(got.otp, round === 0 ? page : null);
      if (r === "taken") { set({ notice: undefined }); return null; }
      if (r !== "rejected") return r;
      record({ event: "mail", kind: "code_rejected" });
      blockOtp(got.messageId, got.otp);
      clearOtpFields(document, got.otp.length);
    }
    return "The site turned down the emailed code three times. Ask it for a new code and type it yourself, then press Try again.";
  }

  /**
   * Reads the link or code the site has just emailed from the candidate's Gmail, through the extension
   * (which reads only messages that arrived since the site was asked, and gives a link only when it
   * points back at this same site). A code is typed into the page's box; a link is opened here, in this
   * tab, as the candidate would open it, and the page it leads to carries on. Null once done; otherwise
   * the sentence that says why not.
   */
  async function verifyByMail(page: AccountPage, guessed = false): Promise<string | null> {
    // This tab never asked the site for a message (no account made, no email given here), yet the site is waiting on
    // one: it was sent for an account made on an earlier try. A link is good for a day (Workday), so look back that
    // far; a code is not (Oracle's last ten minutes), so for a code page only the last quarter of an hour counts.
    // So too when the email is only guessed at (a sign-in turned down after Create Account): that press may have made no
    // account, the one made on an earlier try or in an earlier tab of this run (Axalta, 8 Nov 2026: its one email came
    // nearly ten minutes before the run gave up waiting). A link is only ever taken to this same site.
    // A Create Account the site answered with an error ("An account with this email already exists") sent no email: the
    // moment it was pressed is no start for the wait. CME Group's sign-in then said "Verify your account before you sign
    // in", and Kestrel waited for mail after that press and never asked for the email again (8 Nov 2026).
    const refusedCreate = (() => { try { return !!(JSON.parse(sessionStorage.getItem(TRIED) || "{}") as StepOptions["tried"]).createRefused; } catch { return false; } })();
    const earlier = guessed || ((!recall(MAIL_SINCE) || refusedCreate) && (page.mode !== "code" || VERIFY_FIRST.test(page.error)));
    let since = earlier ? Date.now() - 24 * 3600_000 : Number(recall(MAIL_SINCE)) || Date.now() - 15 * 60_000;
    // A page with a box for the code: the owner's older extension's reader and its rhythm (engine/otp.ts).
    if (page.mode === "code") return codeByMail(since, page);
    let window: number | undefined = earlier ? 25 * 3600_000 : undefined;
    const used = mailUsed();
    // The employer's own name (never the applicant system's: every Oracle employer's mail says "Oracle").
    // The page's own names too (title, logo, "application to X"): a code is only ever taken from a message that names the employer.
    const names = [state.job.company, extractJobMeta(document, ats).company, ats.id === "workday" ? location.hostname.split(".")[0] : "", ...otpHints()].filter((n): n is string => !!n && n.length >= 3 && !/^(oracle|workday|icims|taleo)$/i.test(n));
    set({ notice: "Waiting for the verification email in your Gmail…" });
    const started = Date.now();
    let resentNow = false;
    for (let until = started + MAIL_WAIT_MS; Date.now() < until; await sleep(4000)) {
      const r = await send({ type: "mail:find", since, used, names, window });
      if (!r.ok) return AWAITING;
      if (r.data.status === "off") return r.data.reason;
      if (r.data.status === "waiting") {
        // The page says the account is unconfirmed, and nothing for this site came in the last day: its link is used or out
        // of date (NCR's one email was 13 days old, 8 Nov 2026), and the site sends another only when asked. Asked once.
        // So too when this tab's own email has not come within a minute (see `resendDue`).
        if (page.resend && resendDue({ earlier, waited: Date.now() - started, resent: !!recall(MAIL_RESENT), offered: page.resend.isConnected })) {
          keep(MAIL_RESENT, "1");
          click(page.resend);
          record({ event: "mail", kind: "resend" });
          resentNow = true;
          // The email asked for now is given its own time to come.
          until = Math.max(until, Date.now() + Math.min(MAIL_WAIT_MS, 100_000));
          // A look back a day ends here; for this tab's own email, mail since its first request still counts.
          if (earlier) {
            since = Date.now() - 5000;
            window = undefined;
            keep(MAIL_SINCE, String(since));
          }
        }
        continue;
      }
      const v = r.data.v;
      used.push(v.messageId);
      keep(MAIL_USED, JSON.stringify(used));
      // The account is confirmed now: a sign-in turned down before this ("verify your account first") was not the
      // password being wrong, so the next one is a first try, not a second.
      try { const t = JSON.parse(sessionStorage.getItem(TRIED) || "{}") as StepOptions["tried"]; delete t.signIn; sessionStorage.setItem(TRIED, JSON.stringify(t)); } catch { /* storage blocked */ }
      record({ event: "mail", kind: v.kind });
      if (v.kind === "code") {
        // The page as it is now: the boxes are re-read in case it re-rendered while the mail was on its way.
        const now = readAccountPage(document, ats.id);
        if (!now || now.mode !== "code") return AWAITING;
        const e = await enterCode(now, v.code);
        return e.ok ? null : e.reason;
      }
      // Workday's link goes on to the job it was made for: an email from an earlier run on this site leads to that run's job.
      // It is pointed at the application on screen (same site; `aimLink`).
      const url = aimLink(v.url, location.href);
      if (!safeVerificationLink(url, location.hostname)) return AWAITING;
      // The site's own confirmation address: opened in this tab. The page it leads to signs in and carries on (and brings
      // the tab forward again for that if it needs to): the window is given back first, as this page will not be here to.
      // The page asking is kept: should the site turn the link down as spent, the sign-in is tried again from there.
      keep(LINK_FROM, location.href);
      if (holdsFront) await front.ask(false);
      location.assign(url);
      await sleep(20_000);
      return "The confirmation link in your email did not open. Open it yourself, then press Try again.";
    }
    // Asked again on the page and still nothing: said, so the wait is not mistaken for one about to end (CME Group, 8 Nov 2026).
    if (resentNow && !guessed) return "Kestrel pressed this site's own button to send the confirmation email again, and none has come to your Gmail since. When it comes, open it, then press Try again. (Some Workday sites send none: then sign in there yourself, or use “Forgot your password?”.)";
    // Guessed at and not there: Workday sends one only for an account it has just made (Cohesity's and Tsys's second
    // tries, 8 Nov 2026: their accounts were from the try before), so the refusal was about something else.
    if (guessed) return EXISTED;
    return "The site's confirmation email has not arrived in your Gmail yet. When it does, open it (or type its code here), then press Try again.";
  }

  /**
   * This tab in front of Chrome's window, for a step Chrome must draw (content/front.ts). Whether this page holds it is
   * kept, so a page that leaves while it does gives the window back (below).
   */
  let holdsFront = false;
  const front: Front = {
    ask: async (on) => {
      // Where its window is: one off the screen is moved back onto it, or Chrome never draws this page (place.ts).
      const r = await send({ type: "autopilot:front", on, place: on ? placeOf(window) : undefined });
      const ok = !!(r.ok && r.data);
      holdsFront = on && ok;
      return ok;
    },
    hidden: () => document.visibilityState === "hidden",
    raise: async () => {
      // Chrome takes the keyboard when it comes to the front: nothing in the form keeps it, so a candidate still typing
      // elsewhere types into nothing (review, 9 Nov 2026).
      (document.activeElement as HTMLElement | null)?.blur?.();
      const r = await send({ type: "autopilot:front", on: true, raise: true, place: placeOf(window) });
      const ok = !!(r.ok && r.data);
      holdsFront ||= ok;
      return ok;
    },
  };
  // A page that goes while its tab is in front (the account step's confirmation link opened in this tab) never gave the
  // window back, and every other Autopilot tab then waited 45 s for it (8 Nov 2026).
  addEventListener("pagehide", () => { if (holdsFront) void send({ type: "autopilot:front", on: false }); });

  let appOrigin = "";
  void send({ type: "status" }).then((s) => { if (s.ok) appOrigin = s.data.apiBase ?? ""; });
  let passing = false;
  let inFlight: Promise<string | null> | null = null;
  /**
   * Gets past the account page an employer's site puts before its form, with the candidate's own
   * account: signs in, or creates it the first time. Only when they have asked for that in their
   * profile. Returns null once the page is behind us, or the sentence that says why it is not.
   * Nothing is tried twice: what this tab has attempted on this site is remembered for the session.
   */
  function passGate(): Promise<string | null> {
    // One attempt at a time: a second caller (Autopilot arriving while the page's own attempt runs) gets the same answer.
    return (inFlight ??= attemptGate().finally(() => { inFlight = null; }));
  }
  /** The candidate's account is used on the pages candidates apply through, never on a staff sign-in that shares the host. */
  const candidatePage = () => isCandidatePage(ats.id, location, document.referrer, /^(localhost|127\.0\.0\.1)$/.test(location.hostname) || !!state.boot && location.origin === appOrigin);
  async function attemptGate(): Promise<string | null> {
    if (observing()) return "Observe mode is on in this tab: Kestrel does not sign in here.";
    passing = true;
    try {
      if (!state.boot && !(await load())) return "Kestrel is not connected to your account.";
      const p = state.boot!.profile;
      // Not one of the pages candidates apply through, for someone who has let Kestrel sign in: say so, rather than send them
      // to the setting they have already turned on. iCIMS sent Mercury Insurance's returning candidate to its central sign-in,
      // login.icims.com (8 Nov 2026), a page Kestrel does not know to be the candidate's.
      if (!candidatePage()) { const g = detectGate(document, ats.id); return g ? (p.account.signIn === "yes" && g.kind !== "bot_check" ? NOT_HERE(location.hostname) : g.message) : null; }
      let mailAfterCreate = false;
      // Workday's Create Account and Sign In do nothing in a tab Chrome is not drawing (Autopilot's background tab):
      // the same steps went through with the tab in front (CSI, 30 Oct 2026). Bring it forward for the account step.
      let fronted = false;
      if (apActive && document.visibilityState === "hidden" && readAccountPage(document, ats.id)) {
        fronted = await front.ask(true);
        if (fronted) {
          if (!(await waitFor(() => document.visibilityState === "visible", 3000, 100)) && (await front.raise?.())) await waitFor(() => document.visibilityState === "visible", 3000, 100);
          // A page Chrome starts drawing again can draw its form afresh (Workday): read it once that is over.
          await settle(document, 600, 4000);
        }
      }
      let redrawn = 0;
      try {
      for (let move = 0; move < 10; move++) {
        const gate = detectGate(document, ats.id);
        if (!gate || gate.kind === "password") return null;
        if (p.account.signIn !== "yes") return gate.message;
        if (gate.kind === "bot_check" || captcha()) return "This site is checking that you are a person. Complete the check yourself, then press Try again.";
        let page = readAccountPage(document, ats.id);
        // An account page still drawing (Workday's /login draws its sign-in box after the rest): give it a moment.
        if (!page) { await waitFor(() => readAccountPage(document, ats.id), 8000, 300); page = readAccountPage(document, ats.id); }
        // Gone while it was being read: the page moved on (Oracle, from its email step straight to the form, Emerson 8 Nov 2026).
        if (!page && !detectGate(document, ats.id)) return null;
        if (!page) { record({ event: "account", mode: "unreadable", did: "stopped", gate: gate.kind, path: location.pathname.slice(-60) }); return UNREADABLE; }
        // The emailed link was turned down as spent ("Invalid Token" at Workday's …/login/error): one this tab opened had been
        // opened before (Kestrel's record of used mail was lost when the extension reloaded), or had run out (Medtronic,
        // DraftKings, 8 Nov 2026). Back to the page that asked for it, once, for a clean sign-in; otherwise stop and say so.
        if (page.spentLink) {
          const back = backFromSpentLink(recall(LINK_FROM), location.href, !!recall(LINK_BACK));
          record({ event: "account", mode: page.mode, did: back ? "spent_link_back" : "spent_link", path: location.pathname.slice(-60) });
          if (!back) return SPENT;
          keep(LINK_BACK, "1");
          location.assign(back);
          await sleep(20_000);
          return SPENT;
        }
        // The site has emailed a link or a code: read it from the candidate's Gmail, if they have connected it.
        if (page.awaitingEmail || page.mode === "code") {
          if (page.mode === "code" && page.error && mailUsed().length) return `The site did not accept the emailed code: ${page.error}`;
          const why = await verifyByMail(page);
          set({ notice: undefined });
          if (why) return why;
          await waitFor(() => {
            if (!detectGate(document, ats.id)) return true;
            const now = readAccountPage(document, ats.id);
            return !now || now.mode !== "code" || !!now.error;
          }, 25_000, 300);
          await settle(document, 500, 3000);
          continue;
        }
        // A sign-in already sent and the page back on the form: its message ("Verify your account before you sign
        // in…") can draw a moment after the form does. Read it before deciding the password was turned down.
        if (page.mode === "sign_in" && !page.error && (() => { try { return !!(JSON.parse(sessionStorage.getItem(TRIED) || "{}") as StepOptions["tried"]).signIn; } catch { return false; } })()) {
          await waitFor(() => readAccountPage(document, ats.id)?.error, 6000, 300);
          const again = readAccountPage(document, ats.id);
          if (again?.error) { move--; continue; }
        }
        const needsSecret = page.mode === "sign_in" || page.mode === "create";
        const secret = await send({ type: "account:secret" });
        const held = secret.ok && secret.data ? secret.data : null;
        let tried: StepOptions["tried"] = {};
        try { tried = JSON.parse(sessionStorage.getItem(TRIED) || "{}") as StepOptions["tried"]; } catch { /* storage blocked: every step is then a first */ }
        const r = await accountStep(page, {
          email: p.account.email || p.basics.email, username: p.account.username, password: needsSecret ? held?.password ?? "" : "",
          // The older password goes only to a sign-in form, never to one that makes an account.
          fallback: page.mode === "sign_in" ? held?.fallback : undefined,
          firstName: p.basics.firstName, lastName: p.basics.lastName, phone: p.basics.phone, country: p.basics.country,
        }, { mayAgree: p.standing.acknowledge === "yes", tried, known: !!held?.known, fallbackFirst: !!held?.fallbackFirst });
        try { sessionStorage.setItem(TRIED, JSON.stringify(tried)); } catch { /* as above */ }
        // Redrawn under us: nothing was pressed, so this is not a move. Read the page again once it is still.
        if (!r.ok && r.reason === REDRAWN && redrawn++ < 3) {
          record({ event: "account", mode: page.mode, did: "redrawn" });
          await settle(document, 600, 4000);
          move--;
          continue;
        }
        record({ event: "account", mode: page.mode, did: r.ok ? r.did : "stopped", reason: r.ok ? undefined : r.reason, error: page.error || undefined, awaiting: page.awaitingEmail || undefined, path: location.pathname.slice(-60) });
        // The saved password was turned down on a site Kestrel thought it had an account on: that belief was wrong
        // (or the account was changed there). Forget it, so the next try makes the account instead of signing in again.
        // So too once neither saved password got through.
        if (!r.ok && page.mode === "sign_in" && tried.signIn && (held?.known && !tried.create || r.reason === NEITHER)) void send({ type: "account:forget" });
        // The older password went first here because it got through before, and was turned down: it no longer goes first.
        else if (page.mode === "sign_in" && (!r.ok || r.did === "to_create") && tried.fallback && !tried.create && held?.fallbackFirst) void send({ type: "account:forget" });
        // Refused at sign-in just after this tab made the account: many Workday tenants answer an unconfirmed account
        // with the same "wrong email or password" as a missing one (BD, Clearesult, WK, 30 Oct 2026). The activation
        // email is the way in: look for it once, open it, and sign in again.
        // Not once this tab has opened that email's link: the account is confirmed then, the refusal is about something else,
        // and no second email is coming (GHR, Frostbank, Ensemble, 8 Nov 2026: 150 s spent waiting after "Account Activated").
        if (!r.ok && page.mode === "sign_in" && tried.signIn && tried.create && !tried.createRefused && !tried.existed && !mailAfterCreate && !mailUsed().length) {
          mailAfterCreate = true;
          record({ event: "account", mode: page.mode, did: "verify_after_create" });
          const mailed = await verifyByMail({ ...page, awaitingEmail: true }, true);
          set({ notice: undefined });
          // No email: the account was there before this run, made under another password (17 Workday sites, 8 Nov 2026). The
          // candidate's older password, if they saved one, gets its one sign-in on this form as it stands; the job-site one is not tried again.
          const why = mailed === EXISTED ? onExisted(tried, !!held?.fallback) : mailed;
          if (why === NEITHER) void send({ type: "account:forget" });
          if (why) return why;
          if (mailed === EXISTED) {
            try { sessionStorage.setItem(TRIED, JSON.stringify(tried)); } catch { /* as above */ }
            record({ event: "account", mode: page.mode, did: "existed" });
            continue;
          }
          tried.signIn = false;
          try { sessionStorage.setItem(TRIED, JSON.stringify(tried)); } catch { /* as above */ }
          await settle(document, 500, 3000);
          continue;
        }
        if (!r.ok) return r.reason;
        // Which password it was is kept too, once the tab is through: on this site the older one then goes first next time.
        if (r.did === "signed_in" || r.did === "signed_in_fallback" || r.did === "created" || r.did === "created_again") void send({ type: "account:known", fallback: r.did === "signed_in_fallback" || undefined });
        // From here the site may email a link or a code: only messages after this moment are its answer.
        if (r.did === "created" || r.did === "created_again" || r.did === "gave_email") keep(MAIL_SINCE, String(Date.now() - 5000));
        // The page answers by going away, by turning into another account page, or by saying what is wrong.
        await waitFor(() => {
          if (!detectGate(document, ats.id)) return true;
          const now = readAccountPage(document, ats.id);
          return !now || now.mode !== page.mode || !!now.agree !== !!page.agree || !!now.error || now.awaitingEmail;
        }, 25_000, 300);
        await settle(document, 500, 3000);
      }
      const left = detectGate(document, ats.id);
      if (left) record({ event: "account", mode: readAccountPage(document, ats.id)?.mode ?? "unreadable", did: "gave_up", gate: left.kind, path: location.pathname.slice(-60) });
      return left ? GAVE_UP : null;
      } finally {
        // Give the candidate's window back once the account step is over, however it ended.
        if (fronted && holdsFront) void front.ask(false);
      }
    } finally {
      passing = false;
    }
  }

  /** A form that makes the account as it goes (SuccessFactors "quick apply") asks for the password among its questions. */
  async function inlinePasswords(): Promise<boolean> {
    const boxes = deepQueryAll<HTMLInputElement>(document, "input[type='password']").filter((b) => !b.closest(`[${UI_ATTR}]`) && !isHidden(b) && !b.value);
    if (!boxes.length) return true;
    const secret = await send({ type: "account:secret" });
    if (!secret.ok || !secret.data?.password) return false;
    for (const b of boxes) setText(b, secret.data.password);
    void send({ type: "account:known" });
    return boxes.every((b) => !!b.value);
  }

  // ---- Autopilot --------------------------------------------------------------

  let apActive = false;
  const shown = (el: Element | null | undefined): el is HTMLElement => !!el && !el.closest(`[${UI_ATTR}]`) && (el as HTMLElement).getClientRects().length > 0;
  const pageText = () => (document.body?.innerText || "").slice(0, 30000);
  // Ashby's thank-you screen carries a class of its own: its words are each employer's ("Thanks for your interest in
  // joining Archy!"), and Archy, ARQ, Dandy and Bjak were reported as "no confirmation" though they had been received (8 Nov 2026).
  // Workday's and Oracle's own thank-you screens: see engine/submit.ts.
  const confirmed = (o: ConfirmOptions = {}) => confirmationShowing(document, ats.id, o);
  // Alerts also announce good news ("resume.pdf successfully uploaded"): only what reads as a problem counts.
  /**
   * Workday's own error summary is a row of buttons, "Errors Found" then one per field ("Error-Phone Number"), with no
   * automation id or alert role: Autopilot saw no error and stopped with "Could not move to the next step" (Stanley Black
   * & Decker, 8 Nov 2026). Those buttons name the fields the step refused.
   */
  const errorButtons = () => Array.from(document.querySelectorAll<HTMLElement>("button, [role='button'], a")).filter(shown).map((b) => b.innerText.trim()).filter((t) => /^Error-./.test(t));
  /** The summary's own head ("Errors Found", "2 Errors"): a refusal even when its list is folded away or is not made of buttons. */
  const errorHead = () => Array.from(document.querySelectorAll<HTMLElement>("button, [role='button']")).filter(shown).some((b) => /^(\d+ )?errors? found( \(?\d+\)?)?$|^\d+ errors?$/i.test(b.innerText.trim()));
  /** What a field Workday has marked invalid says under it ("The field Phone Number is required and must have a value."). */
  const invalidSaid = () => Array.from(document.querySelectorAll<HTMLElement>("[aria-invalid='true']")).filter(shown)
    .flatMap((c) => `${c.getAttribute("aria-errormessage") || ""} ${c.getAttribute("aria-describedby") || ""}`.split(/\s+/).filter(Boolean).map((id) => document.getElementById(id)))
    .filter(shown).map((e) => e.innerText.trim()).filter((t) => /required|invalid|must|enter/i.test(t));
  /**
   * The fields Oracle has marked invalid, by their labels: its summary only counts them ("You have 13 issues that need to
   * be fixed…"), and five runs stopped on that with every field reading as filled (Hilton, Subaru, GCI, ADI, Photon, 8 Nov 2026).
   */
  const invalidNamed = () => [...new Set(Array.from(document.querySelectorAll<HTMLElement>("[aria-invalid='true']")).filter(shown).map((c) => {
    const by = (c.getAttribute("aria-labelledby") || "").split(/\s+/).map((id) => document.getElementById(id)?.innerText.trim()).filter(Boolean).join(" ");
    return (c.getAttribute("aria-label") || by || (c.id && document.querySelector<HTMLElement>(`label[for="${CSS.escape(c.id)}"]`)?.innerText.trim()) || "").replace(/\s+/g, " ").slice(0, 60);
  }).filter(Boolean))];
  /**
   * The fields marked invalid on screen just before the last press (Next or Submit): one marked after it, on a press that
   * did not move, is a refusal even with no alert to say so (Greenhouse and Lever mark the box and write under it).
   */
  let invalidBefore: Set<Element> | null = null;
  const newlyInvalid = () => (invalidBefore ? Array.from(document.querySelectorAll<HTMLElement>("[aria-invalid='true']")).filter(shown).filter((e) => !invalidBefore!.has(e)) : []);
  const snapshotInvalid = () => { invalidBefore = new Set(Array.from(document.querySelectorAll("[aria-invalid='true']")).filter(shown)); };
  /** What a field marked invalid says about itself (its aria-errormessage / aria-describedby), up to 200 characters. */
  const invalidMessage = (c: Element) => `${c.getAttribute("aria-errormessage") || ""} ${c.getAttribute("aria-describedby") || ""}`.split(/\s+/).filter(Boolean)
    .map((id) => document.getElementById(id)).filter(shown).map((e) => e.innerText.trim()).filter(Boolean).join(" ").slice(0, 200);
  const formErrors = (max = 240) => {
    // Oracle announces its own progress in an alert region ("The form Address form loaded"): news, not a refusal. Hilton
    // stopped on that line alone (8 Nov 2026).
    const said = Array.from(document.querySelectorAll<HTMLElement>("[data-automation-id='errorMessage'], [data-automation-id='errorBanner'], [role='alert'], .error-message, .errors, .iCIMS_ErrorMessage, .iCIMS_Message_Error")).filter(shown).map((e) => e.innerText.trim()).filter((t) => t && !/success|uploaded|saved\b|added\b/i.test(t) && !/\bloaded\.?$/i.test(t));
    const named = errorButtons();
    const below = ats.id === "workday" ? invalidSaid().filter((t) => !said.some((s) => s.includes(t))) : [];
    const workday = !said.some((t) => /errors? found/i.test(t)) && (named.length || below.length || (ats.id === "workday" && errorHead()));
    const oracle = ats.id === "oracle" && said.length ? invalidNamed() : [];
    // Marked invalid since the press, on a form that said nothing else (Greenhouse, Lever): their names and what each says.
    const fresh = !said.length && !workday && !oracle.length ? newlyInvalid() : [];
    const freshSaid = fresh.length ? [`Not accepted: ${[...new Set(fresh.map((c) => { const by = (c.getAttribute("aria-labelledby") || "").split(/\s+/).map((id) => document.getElementById(id)?.innerText.trim()).filter(Boolean).join(" "); return (c.getAttribute("aria-label") || by || (c.id && document.querySelector<HTMLElement>(`label[for="${CSS.escape(c.id)}"]`)?.innerText.trim()) || "").replace(/\s+/g, " ").slice(0, 60); }).filter(Boolean))].slice(0, 8).join("; ")}.`, ...new Set(fresh.map(invalidMessage).filter(Boolean))] : [];
    return [...(oracle.length ? [`Not accepted: ${oracle.slice(0, 8).join("; ")}.`] : []), ...said, ...(workday ? ["Errors Found", ...named, ...[...new Set(below)]] : []), ...freshSaid].join(" ").slice(0, max);
  };
  /** Each report item the form has marked invalid, with what it says about it: Workday's summary rows, and aria-invalid boxes. */
  const fieldErrors = (report: FillReport): Map<string, string> => {
    const out = new Map<string, string>();
    for (const r of refusedWith(errorButtons(), report.items.map((i) => i.label))) {
      const item = report.items.find((i) => i.label === r.label);
      if (item && r.message) out.set(item.uid, r.message.slice(0, 200));
    }
    for (const item of report.items) {
      if (out.has(item.uid)) continue;
      const el = deepQueryAll(document, `[${ID_ATTR}="${item.uid}"]`)[0];
      const bad = el && (el.matches("[aria-invalid='true']") ? el : el.querySelector("[aria-invalid='true']"));
      if (bad && shown(bad)) out.set(item.uid, invalidMessage(bad) || "The form marked this field invalid");
    }
    return out;
  };
  /**
   * The page around a press of Save and Continue, for a run that stops as "stuck": counts, flags and the page's own
   * labels only, never what was typed. Says whether the step had drawn, whether Chrome was drawing the tab, and whether
   * the button could be pressed (8 Nov 2026: 11 Workday runs stopped with nothing on screen to say why).
   */
  const look = () => {
    const btn = advanceButton();
    const vis = (sel: string) => Array.from(document.querySelectorAll<HTMLElement>(sel)).filter(shown);
    const found = discoverFields(document);
    return {
      at: Date.now(), step: stepNow(), visible: document.visibilityState, focused: document.hasFocus(),
      stepPage: vis("[data-automation-id^='applyFlow'][data-automation-id$='Page']").map((p) => p.getAttribute("data-automation-id")).filter((id) => id !== "applyFlowPage").join(" "),
      fields: found.filter((f) => !isHidden(f.el)).length, hiddenFields: found.filter((f) => isHidden(f.el)).length,
      formFields: vis("[data-automation-id^='formField-']").length,
      accountLeft: document.querySelectorAll("[data-automation-id='createAccountCheckbox'], [data-automation-id='signInContent'], input[data-automation-id='password']").length,
      busy: vis("[aria-busy='true'], [role='progressbar'], [data-automation-id*='loading' i], [data-automation-id*='spinner' i]").length,
      dialogs: vis("[role='dialog'], [aria-modal='true']").length,
      invalid: document.querySelectorAll("[aria-invalid='true']").length,
      errorHead: errorHead(), errorButtons: errorButtons().length,
      button: btn ? `${btn.el.getAttribute("data-automation-id") || btn.el.tagName.toLowerCase()} "${(btn.el.innerText || "").trim().slice(0, 30)}"${(btn.el as HTMLButtonElement).disabled || btn.el.getAttribute("aria-disabled") === "true" ? " off" : ""}` : "",
    };
  };
  /** The fields a refused step names ("Error-Phone Number", "The field Phone Number is required"): typed again on the retry. */
  const refusedFields = (): string[] => {
    const out = refusedLabels(errorButtons(), state.report?.items.map((i) => i.label) ?? []);
    for (const m of formErrors().matchAll(/The field (.{2,80}?) is required/g)) out.push(m[1]);
    // Oracle's summary only counts them: the fields it marked invalid were kept as they were on the retry, and refused
    // again (Photon's e-signature, 8 Nov 2026). Entered afresh, the address from its ZIP code (engine: oracleGeo).
    if (ats.id === "oracle") out.push(...invalidNamed());
    return [...new Set(out.map((t) => t.trim()).filter(Boolean))];
  };
  /** A challenge the candidate has to solve. Kestrel never attempts these. */
  /** reCAPTCHA's "I'm not a robot" box, still unticked (JazzHR): its answer field stays empty until the candidate ticks it. */
  const captchaBox = () => Array.from(document.querySelectorAll<HTMLIFrameElement>("iframe[src*='recaptcha/api2/anchor'], iframe[src*='recaptcha/enterprise/anchor']")).some((f) => {
    if (/[?&]size=invisible/.test(f.src)) return false;
    const r = f.getBoundingClientRect();
    if (r.width < 200 || r.height < 60 || getComputedStyle(f).visibility === "hidden") return false;
    return !(f.closest("form") ?? document).querySelector<HTMLTextAreaElement>("textarea[name='g-recaptcha-response']")?.value;
  });

  const captcha = () => Array.from(document.querySelectorAll<HTMLIFrameElement>("iframe[src*='recaptcha/api2/bframe'], iframe[src*='hcaptcha.com/captcha'], iframe[src*='recruiteecdn.com/captcha'], iframe[src*='challenges.cloudflare.com'], iframe[src*='captcha-delivery.com']")).some((f) => {
    const r = f.getBoundingClientRect();
    return r.width > 120 && r.height > 120 && getComputedStyle(f).visibility !== "hidden";
  }) || captchaBox() || hcaptchaBox(document);
  /** Some sites email a one-time code before accepting a submission. Only the candidate can supply it. */
  const codeStep = () => /(security|verification) code/i.test(pageText()) && !!document.querySelector("input[id*='security' i], input[name*='security' i], input[id*='verification' i], input[autocomplete='one-time-code']");

  const advanceButton = () => findAdvanceButton(document);

  /**
   * Runs one queued application start to finish. Stops — leaving the tab open and
   * filled — the moment anything needs the candidate: a required question we will
   * not answer, a sign-in wall, a CAPTCHA, a validation error.
   */
  /**
   * The application agent (web app: lib/agent): a model works through what the built-in filler left on
   * this page. The server decides; this side shows it the page, carries out what it asks, and reports
   * back. Returns what it said it did, or why it stopped.
   */
  /** Why the agent could not run on this page (its service refused, the server was down), for the run's stop message. */
  let agentTrouble = "";
  const ownerOnlyOf = (i: ReportItem) => ownerOnly(i.label, { company: state.job.company, languages: state.boot?.profile.extras.languages, options: i.options });
  /**
   * A question worth the model's call: open, not the candidate's alone, and either required or the employer's own question.
   * Sensitive items, profile gaps the filler reported (an optional second address line) and cover letters are not: the
   * agent was called for those alone, and its leaves then let the drafter write over them (agent, 9 Nov 2026).
   */
  const askable = (i: ReportItem) => i.kind !== "file" && !i.sensitive && (i.status === "unanswered" || i.status === "suggested" || i.status === "failed")
    && (i.required || (i.key === "custom" && !laterAddressLine(i.label))) && i.key !== "cover_letter" && !ownerOnlyOf(i);
  const AGENT_OPEN = new Set(["unanswered", "suggested", "failed", "needs_you"]);

  /**
   * The application agent (web app: lib/agent): a model works through what the built-in filler left on
   * this page. The server decides; this side shows it the page, carries out what it asks, and reports
   * back. Returns what it said it did, or why it stopped.
   */
  async function agentPass(allowConsent: boolean, application: string, opts: { blocked?: string; earlier?: Array<{ label: string; value: string }> } = {}): Promise<string> {
    const report = state.report;
    if (!report) return "";
    // What only the candidate answers is said plainly, with no call to the model.
    for (const i of report.items) {
      const own = AGENT_OPEN.has(i.status) && i.kind !== "file" ? ownerOnlyOf(i) : null;
      if (own) i.reason = own.reason;
    }
    if (!report.items.some(askable) && !formErrors() && !opts.blocked) return "";
    let session: string | undefined;
    let results: AgentActionResult[] | undefined;
    let doneOnce = false;
    for (let round = 0; round < 8; round++) {
      const errs = fieldErrors(report);
      const observation: AgentObservation = {
        url: location.href, step: stepNow(), errors: formErrors(800) || undefined,
        ...(round === 0 && opts.blocked ? { blocked: opts.blocked } : {}),
        ...(opts.earlier?.length ? { earlier: opts.earlier.slice(-40) } : {}),
        fields: report.items.filter((i) => i.kind !== "file").map((i): AgentField => ({
          uid: i.uid, label: i.label, kind: i.kind, required: i.required, status: errs.has(i.uid) && (i.status === "filled" || i.status === "kept") ? i.status : errs.has(i.uid) ? "failed" : i.status,
          value: i.value, options: i.options, maxLength: i.maxLength, section: i.section,
          reason: i.suggestion ? `${i.source === "profile" ? "From the candidate's profile" : "From a past answer"}: ${i.suggestion}` : i.reason,
          sensitive: i.sensitive || undefined,
          // An AI-use attestation is never a consent the candidate's rule covers.
          consent: (i.key === "acknowledgement" && !/AI-use attestation/i.test(i.reason ?? "")) || undefined,
          ...(i.inputType ? { inputType: i.inputType } : {}),
          ...(i.placeholder ? { placeholder: i.placeholder } : {}),
          ...(i.context ? { context: i.context } : {}),
          ...(i.format ? { format: i.format } : {}),
          ...(i.kind === "combobox" && !(i.options ?? []).some((o) => o.trim()) ? { typeahead: true } : {}),
          ...(errs.get(i.uid) ?? i.error ? { error: errs.get(i.uid) ?? i.error } : {}),
          ...(i.optionsPartial ? { optionsPartial: true, optionCount: i.options?.length } : {}),
        })),
      };
      const res = await send({ type: "agent:step", payload: { session, job: { title: state.job.title, company: state.job.company, aliases: companyAliases(), description: state.job.description, url: state.job.url, location: state.job.location }, observation, results, allowConsent, application } });
      if (!res.ok) { agentTrouble = res.error; record({ event: "agent", error: res.error }); return `The agent stopped: ${res.error}`; }
      agentTrouble = "";
      const out = res.data;
      session = out.session;
      results = [];
      /** Carries one action out. A write that throws is a failed write, never a run left hanging (agent, 9 Nov 2026). */
      const carry = async (a: Exclude<AgentAction, { tool: "leave" }>, item: ReportItem): Promise<WriteResult> => {
        try {
          if (a.tool === "check") return await applyAnswer(document, a.uid, a.checked ? "checked" : "unchecked", br, item.key);
          const values = a.value.split(/\s*\|\s*/).filter(Boolean);
          // The agent's value is one of the list's own rows: chosen as written, before the key's own reading of it (an
          // acknowledgement's "yes" matching refuses "I acknowledge" among two accepting rows).
          const exact = !!item.options?.length && values.every((v) => item.options!.some((o) => normText(o) === normText(v)));
          return await applyAnswers(document, a.uid, values, br, exact ? "custom" : item.key);
        } catch (e) {
          return { ok: false, reason: e instanceof Error ? e.message : String(e) };
        }
      };
      const tried: Array<{ a: Exclude<AgentAction, { tool: "leave" }>; item: ReportItem; r: WriteResult }> = [];
      for (const a of out.actions) {
        const item = report.items.find((i) => i.uid === a.uid);
        if (!item) { results.push({ id: a.id, ok: false, reason: "That field is gone from the page" }); continue; }
        if (a.tool === "leave") {
          // A needs_you item stays one (it is still the candidate's), and a failed one stays failed.
          Object.assign(item, { status: item.status === "failed" || item.status === "needs_you" ? item.status : "unanswered", reason: a.reason, leftByAgent: true });
          results.push({ id: a.id, ok: true });
          continue;
        }
        tried.push({ a, item, r: await carry(a, item) });
      }
      // Lists that never open in a tab Chrome is not drawing, and Workday's dates (taken only when focus leaves them): tried
      // again with the tab in front.
      const again = tried.filter((t) => !t.r.ok && (/did not (load|open)|no options/i.test(t.r.reason) || (ats.id === "workday" && t.item.kind === "date_parts")));
      if (again.length && document.visibilityState === "hidden") await inFront(front, async () => { for (const t of again) t.r = await carry(t.a, t.item); });
      for (const { a, item, r } of tried) {
        if (r.ok) {
          acceptedAi.add(a.uid);
          Object.assign(item, { status: "filled", value: r.shown, source: "ai", suggestion: undefined, leftByAgent: undefined, error: undefined, reason: out.model?.startsWith("mock:") ? "Answered by the stand-in model (no API credits), from your record" : "Answered by the agent" });
          mark(item);
        } else {
          Object.assign(item, { status: "failed", reason: r.reason.replace(/your saved answer/gi, "this answer"), ...(r.options?.length ? { options: r.options } : {}) });
        }
        results.push({ id: a.id, ok: r.ok, shown: r.ok ? r.shown : undefined, reason: r.ok ? undefined : r.reason.replace(/your saved answer/gi, "this answer"), ...(!r.ok && r.options?.length ? { options: r.options.slice(0, 400) } : {}) });
      }
      retally();
      paint();
      record({ event: "agent", round, model: out.model, actions: out.actions.length, done: out.done, turns: out.turns, usage: out.usage });
      if (out.done && !out.actions.length) return out.summary ?? "";
      if (!out.actions.length && round > 0) return "";
      await sleep(300); // dependent questions appear once an answer is in
      const had = new Set(report.items.map((i) => i.uid));
      if (state.report === report) {
        // Fields that appeared because of an answer ("Please specify" under Other) are filled by the filler as it would any
        // field, rows peeked and all; what it cannot answer joins the report for the agent's next round.
        const fresh = await runAutofill({ doc: document, profile: state.boot!.profile, answers: state.boot!.answers, company: state.job.company, companyAliases: companyAliases(), jobLocation: state.job.location, bridge: br, write: true, onItem: mark, skipUids: had }).catch(() => null);
        for (const it of fresh?.items ?? []) if (!report.items.some((i) => i.uid === it.uid)) report.items.push(it);
        retally();
        paint();
      }
      // Done, with answers in the same breath: once more only if they opened something or did not take.
      if (out.done) {
        const opened = report.items.some((i) => !had.has(i.uid) && askable(i));
        if (doneOnce || (!opened && results.every((r) => r.ok))) return out.summary ?? "";
        doneOnce = true;
      }
    }
    return "";
  }

  async function autopilot(job: AutopilotJob) {
    apActive = true;
    // On Kestrel's own Autopilot page the application shows in a frame: that frame is this run's page, as a tab's top is.
    const root = window.top === window || (!!job.framed && window.parent === window.top);
    // A frame doing this run's work (iCIMS draws the application in one) says so, and the page around it waits for it.
    const heardAt = root ? hearBusy(window, job.run.id) : () => 0;
    let claimed = false;
    const claim = () => { if (!root && !claimed) { claimed = true; sayBusy(window, job.run.id, () => apActive); } };
    apCompany = job.run.company || "";
    const SUBMITTED = "kestrel:ap-submitted";
    const OPENED = "kestrel:ap-opened";
    const HOME = "kestrel:ap-home";
    const mark = pressMark(job.run.id, job.attempt);
    /**
     * Workday's "Something went wrong. Please refresh the page" where a step should be: the page is reloaded, as it asks,
     * twice at most in a run (the script on the reloaded page carries the run on). After that, the run stops naming it.
     */
    const RELOADS = "kestrel:ap-reloads";
    const asksRefresh = () => ats.id === "workday" && workdayAsksRefresh(document);
    const refreshed = (): number => { try { const r = JSON.parse(sessionStorage.getItem(RELOADS) || "null") as { mark?: string; n?: number } | null; return r?.mark === mark ? r.n ?? 0 : 0; } catch { return 0; } };
    const REFRESH_FAILED = "Workday kept saying \u201cSomething went wrong. Please refresh the page\u201d where this step should be, after two reloads. Try again later.";
    const reloadForWorkday = (): boolean => {
      const n = refreshed();
      if (n >= 2) return false;
      try { sessionStorage.setItem(RELOADS, JSON.stringify({ mark, n: n + 1 })); } catch { return false; }
      record({ event: "reload", step: stepNow(), n: n + 1 });
      apActive = false;
      location.reload();
      return true;
    };
    const PRESSED = "kestrel:ap-pressed";
    const all: ReportItem[] = [];
    let steps = 0;
    let pressedAt: number | undefined;
    /** The last Save and Continue: the page as it was pressed, and the button pressed (for a stuck run's capture). */
    let press: { look: ReturnType<typeof look>; el: HTMLElement; fronted?: boolean } | undefined;
    /** The last time this run brought its tab forward for a step, and whether Chrome then drew it (for the same capture). */
    let lastFront: { fronted: boolean; shown: boolean | null } | undefined;
    /**
     * Submit pressed for this run on an earlier page of this tab: a form that posts loads a new page, which carries on from
     * here (iCIMS's "Submit Profile" leads to its next page). Not one older than half an hour: that is another attempt.
     */
    const PRESS = "kestrel:ap-press";
    const carried = ((): Press | null => {
      try { const p = JSON.parse(sessionStorage.getItem(PRESS) || "null") as Press | null; return p?.run === job.run.id && Date.now() - p.at < 30 * 60_000 ? p : null; } catch { return null; }
    })();
    if (carried) pressedAt = carried.at;
    /** The page already read as a thank-you before the last press (an intro that thanks the candidate): its words do not answer it. */
    let saidBefore = false;
    const confirmedNow = () => confirmed({ pressed: !!pressedAt, ignoreText: saidBefore });
    /** Still inside the application: a step, or a form, with its button to press. */
    const inForm = () => !!advanceButton() && (!!stepNow() || looksLikeApplication()) && !(detectGate(document, ats.id) && detectGate(document, ats.id)!.kind !== "password");
    /** The page that came back after Submit was pressed on it (a form that posts loads it again), with that same Submit. */
    const sameSubmit = () => {
      const b = advanceButton();
      return !!carried && carried.path === location.pathname && b?.kind === "submit" && advanceLabel(b.el) === carried.label;
    };
    const BEFORE_SUBMIT = new Set<AutopilotStop>(["no_form", "fill_error", "blockers", "gate", "captcha", "disabled", "no_button", "review", "stuck", "too_many_steps", "answer_dropped"]);
    const finish = async (result: AutopilotResult["state"], reason: string, stop: AutopilotStop) => {
      apActive = false;
      // Submit was pressed in this run and the page has left the form since, with no confirmation Kestrel can read: the
      // application may well have gone, so this is not a run to simply try again (Tempus, 8 Nov 2026: "Filled. Review it
      // and submit" on Workday's home page, which is where Workday puts its "Congratulations!" after a Submit).
      if (pressedAt && result !== "submitted" && result !== "skipped" && BEFORE_SUBMIT.has(stop) && !inForm()) {
        result = "needs_you";
        stop = "no_confirmation";
        reason = "Submit was pressed and the page then left the form, but Kestrel did not recognise a confirmation. Look for the employer's confirmation email before applying again.";
      }
      try { sessionStorage.removeItem(PRESS); } catch { /* storage blocked */ }
      if (state.report) for (const i of state.report.items) if (!all.includes(i)) all.push(i);
      const stats = { total: all.length, filled: 0, kept: 0, needsYou: 0, suggested: 0, unanswered: 0, failed: 0 };
      for (const i of all) stats[i.status === "needs_you" ? "needsYou" : i.status]++;
      set({ notice: result === "submitted" ? "Autopilot submitted this application." : result === "ready" ? "Autopilot filled this application. Review it and press Submit." : `Autopilot stopped: ${reason}`, logged: result === "submitted" ? "applied" : state.logged });
      const capture: FormCapture | undefined = result === "submitted" || result === "skipped" ? undefined : {
        ats: ats.id, url: `${location.origin}${location.pathname}`, title: document.title.slice(0, 200), step: stepNow(), errors: formErrors(),
        buttons: Array.from(document.querySelectorAll<HTMLElement>("button, [role='button'], input[type='submit']")).filter(shown).map((b) => (b.innerText || (b as HTMLInputElement).value || b.getAttribute("aria-label") || "").trim().slice(0, 60)).filter(Boolean).slice(0, 25),
        fields: all.map((i) => ({ label: i.label.slice(0, 200), kind: i.kind, key: i.key, required: i.required, status: i.status, reason: i.reason?.slice(0, 200), options: i.options?.slice(0, 30), section: i.section })),
        extension: chrome.runtime.getManifest().version,
        // Also for a step that never drew (no press yet) and for a Save and Continue Workday kept switched off.
        diag: (stop === "stuck" || stop === "disabled") && (press || lastFront) ? {
          press: press?.look ?? {}, stop: { ...look(), front: !lastFront?.fronted ? "no" : lastFront.shown ? "shown" : "not shown" },
          sameButton: !!press && advanceButton()?.el === press.el, buttonConnected: !!press?.el.isConnected, fronted: !!(press?.fronted || lastFront?.fronted),
        } : undefined,
      };
      await send({
        type: "autopilot:result",
        runId: job.run.id,
        payload: { state: result, reason, url: location.href, stop, pressedAt, steps, capture, opened: sessionStorage.getItem(OPENED) === mark || undefined, receipt: all.length ? { ats: ats.id, stats, items: all.map((i) => ({ label: i.label, status: i.status, value: i.value, source: i.source, reason: i.reason, key: i.key, kind: i.kind, required: i.required || undefined, options: i.status === "filled" || i.status === "kept" ? undefined : i.options?.slice(0, 14) })) } : undefined },
      });
    };

    // A fresh document right after our Submit click is the confirmation page.
    if (sessionStorage.getItem(SUBMITTED) === job.run.id && (confirmedNow() || /confirm|thank|success|submitted/i.test(location.pathname))) {
      sessionStorage.removeItem(SUBMITTED);
      mount();
      return finish("submitted", "", "submitted");
    }

    await waitFor(() => pageReady, 8000, 100);
    // Before anything is typed or any account is made: is this an employer the candidate has ruled out? The
    // queue checks the name it was given; this checks the names the page itself goes by (a posting can be
    // listed without one, or lead somewhere else).
    if (root && (await load())) {
      const ruledOut = companyExcluder(state.boot!.profile.preferences.excludeCompanies);
      const names = [job.run.company, extractJobMeta(document, ats).company, ats.id === "workday" ? location.hostname.split(".")[0] : ""];
      if (names.some((n) => !!n && ruledOut(n))) { mount(); return finish("skipped", "This employer is on your excluded list.", "excluded"); }
    }
    const signsIn = () => state.boot?.profile.account.signIn === "yes";
    // iCIMS draws the posting and its form in a frame of its own; the page around it is the employer's site, with forms of its
    // own: CAPTRUST's "Send Message" form was filled as the application and the run ended "Filled. Review it and submit"
    // (8 Nov 2026). There the frame is the run's.
    const icimsWrapper = () => root && ats.id === "icims" && !!document.querySelector("iframe#icims_content_iframe, iframe[src*='in_iframe=1']");
    // An account page can look like a short form (an email, two passwords, a box to tick): it is not one.
    const formShowing = () => !icimsWrapper() && looksLikeApplication() && !(detectGate(document, ats.id) && detectGate(document, ats.id)!.kind !== "password");
    // A posting that shows its system's own Apply button is not going to grow a form by waiting: a few seconds, then press it.
    const opened = Date.now();
    let found = await waitFor(() => formShowing() || !!detectGate(document, ats.id) || (Date.now() - opened > 4000 && !!knownApplyControl(document, ats.id)), 20_000, 500) && formShowing();
    const framed = () => !!document.querySelector("iframe[src*='greenhouse'], iframe[id*='grnhse'], iframe[src*='lever.co'], iframe[src*='ashbyhq'], iframe[src*='icims'], iframe[src*='workable']");
    // The posting without its form: press the posting's own Apply, once, and look again. Where that
    // loads another page, the script there picks the run up from the start. Some systems draw the whole
    // posting inside a frame of their own (iCIMS): there the frame holds the button, and presses it.
    const ownFrame = !root && ats.id !== "generic" && window.innerWidth >= 480 && window.innerHeight >= 240;
    // (Not once Submit was pressed in this run: a page after it that offers "Apply" offers another job.)
    if (!found && !carried && (root ? !framed() : ownFrame) && !detectGate(document, ats.id) && sessionStorage.getItem(OPENED) !== mark) {
      const apply = findApplyControl(document, ats.id);
      if (apply) {
        claim();
        sessionStorage.setItem(OPENED, mark);
        click(apply);
        found = await waitFor(() => formShowing() || !!detectGate(document, ats.id), 20_000, 500) && formShowing();
      }
    }
    if (!found) {
      // A sign-in, an email check or a bot check is dealt with, or reported, by whichever frame shows it.
      const wall = detectGate(document, ats.id);
      if (wall && (root || ownFrame)) {
        claim();
        mount();
        await load();
        // (After a Submit of this run, an account page is reported, not dealt with: what it leads to is not this form.)
        const why = signsIn() && !carried ? await passGate() : wall.message;
        if (why) return finish("needs_you", why, "gate");
        // Through. The form may be on this page now, or on the one this just led to (whose script takes over).
        found = await waitFor(() => formShowing(), 30_000, 500);
        if (found) await settle(document, 800, 6000);
        if (!found) {
          const apply = sessionStorage.getItem(OPENED) !== mark && !carried ? findApplyControl(document, ats.id) : null;
          if (apply) { sessionStorage.setItem(OPENED, mark); click(apply); found = await waitFor(() => formShowing(), 20_000, 500); }
        }
      }
    }
    // Workday's apply flow is up (its step bar names the step) and the step under it has not drawn: not a page without a
    // form (Recar, 8 Nov 2026), the stall below. Waited for, with the tab in front if Chrome is not drawing it.
    if (!found && root && ats.id === "workday" && stepNow() && !detectGate(document, ats.id)) {
      const drawn = lastFront = await untilDrawn(() => formShowing() || asksRefresh(), front, { here: 8000, front: 20_000 }, () => settle(document, 800, 6000));
      record({ event: "drawn", step: stepNow(), ...drawn });
      if (asksRefresh()) { if (reloadForWorkday()) return; mount(); return finish("needs_you", REFRESH_FAILED, "stuck"); }
      found = drawn.ready;
    }
    if (!found) {
      const wall = detectGate(document, ats.id);
      if (wall && (root || ownFrame)) { mount(); return finish("needs_you", wall.message, "gate"); }
      if (!root) { apActive = false; return; } // another frame may hold the form
      // Workday's Candidate Home, where its activation link can leave the candidate: an application to this job listed
      // there is theirs to check, never one to make again; otherwise back to the posting, once, to press its Apply afresh.
      const home = ats.id === "workday" ? candidateHome(document, job.run.title) : null;
      if (home === "listed") {
        mount();
        return finish("needs_you", `Your Candidate Home on this site already lists an application for ${job.run.title}. Check it there (or finish it, if it is a draft): Kestrel does not apply twice.`, "gate");
      }
      if (home === "elsewhere" && sessionStorage.getItem(HOME) !== mark && /^https?:/i.test(job.run.url)) {
        sessionStorage.setItem(HOME, mark);
        sessionStorage.removeItem(OPENED);
        apActive = false;
        location.assign(job.run.url);
        return;
      }
      if (framed()) {
        // …and if none does, say so rather than leave the run to time out: ask again whether it is still open. A frame
        // still at work on the run (signing in, waiting for an email, a profile, the next page of a wizard) is waited for: it
        // says how the run ends. One showing Kestrel's panel counts as at work for up to twenty minutes (iCIMS, 8 Nov 2026).
        const waitedFrom = Date.now();
        const end = await awaitFrames({
          heardAt: () => (framesAtWork(document) && Date.now() - waitedFrom < 20 * 60_000 ? Date.now() : heardAt()),
          stillOpen: async () => { const still = await send({ type: "autopilot:hello", lane: laneName() }); return !!(still.ok && still.data && still.data.run.id === job.run.id); },
        });
        if (end === "closed") { apActive = false; return; }
        // A frame of this site has pressed the posting's Apply for this run (iCIMS's, sharing this tab's storage): it is at
        // work even between its pages, when it cannot say so.
        if (sessionStorage.getItem(OPENED) === mark) { apActive = false; return; }
      }
      mount();
      if (confirmedNow()) return finish("submitted", "", "submitted");
      if (lastFront?.fronted && !lastFront.shown) return finish("needs_you", NOT_DRAWN, "stuck");
      return finish("failed", "No application form was found on this page", "no_form");
    }
    claim();
    mount();
    set({ open: true, notice: `Autopilot is applying to ${job.run.title}.` });
    // Submit was pressed on this page, and it came back with that same Submit: it is not pressed again.
    const cameBack = () => finish("needs_you", formErrors() ? `The form reported: ${formErrors()}` : "Submit was pressed, and the same form came back without a confirmation. Look for the employer's confirmation email before applying again.", formErrors() ? "errors_after_submit" : "no_confirmation");
    if (carried && (await waitFor(() => !!advanceButton(), 5000, 300)) && sameSubmit()) return cameBack();

    /**
     * Repairs (fill again after the form refused a press): two per page and four per run. One for the whole run let a single
     * refusal on step 1 end the run at the next refusal on step 3 (agent, 9 Nov 2026).
     */
    let repairsHere = 0;
    let repairsRun = 0;
    let pageAt: string | null = null;
    const mayRepair = () => repairsHere < 2 && repairsRun < 4;
    const repaired = () => { repairsHere++; repairsRun++; };
    /** The page's Next was switched off and the agent was asked about it, once per page. */
    let hintedAt: string | null = null;
    /** What earlier pages of this run were answered with: the agent sees it, so this page agrees with them. */
    const EARLIER = `kestrel:ap-earlier:${job.run.id}`;
    const earlier = (): Array<{ label: string; value: string }> => { try { return JSON.parse(sessionStorage.getItem(EARLIER) || "[]"); } catch { return []; } };
    const keepEarlier = (items: ReportItem[]) => {
      const list = earlier().filter((e) => !items.some((i) => i.label === e.label));
      for (const i of items) if ((i.status === "filled" || i.status === "kept") && i.kind !== "file" && i.label && i.value) list.push({ label: i.label.slice(0, 120), value: i.sensitive ? "answered" : i.value.slice(0, 80) });
      try { sessionStorage.setItem(EARLIER, JSON.stringify(list.slice(-60))); } catch { /* storage blocked */ }
    };
    /**
     * This page's answers, saved before it is left: what the agent wrote (ai_accepted) is kept for the next form, from every
     * page of a wizard, where it had been kept only from the page Submit was pressed on (agent, 9 Nov 2026).
     */
    const savePage = async (report: FillReport) => {
      keepEarlier(report.items);
      const items = collectAnswers(document, report).map(({ uid, ...a }) => ({ ...a, source: sourceOf(a.question, uid, a.answer) }));
      if (items.length) await send({ type: "saveAnswers", payload: { company: state.job.company, items } });
    };
    /** Plain acknowledgements ("I have read…", "information is accurate"); legal questions and AI-use promises stay untouched. */
    const acknowledge = async (report: FillReport) => {
      if (!job.settings.acceptConsent) return;
      for (const i of report.items.filter((x) => x.status === "needs_you" && x.key === "acknowledgement" && !/AI-use attestation/i.test(x.reason ?? ""))) {
        const r = await applyAnswer(document, i.uid, i.kind === "checkbox" ? "checked" : "yes", br, "acknowledgement");
        if (r.ok) Object.assign(i, { status: "filled", value: r.shown, source: "profile", reason: "Acknowledged under your Autopilot rules" });
      }
    };
    /** The agent's pass over this page; what it could not do is remembered for the stop message. */
    const agentOn = async (blocked?: string) => {
      const said = await agentPass(job.settings.acceptConsent, `run:${job.run.id}`, { blocked, earlier: earlier() });
      if (said) set({ notice: said });
      return said;
    };
    /** The stop for required questions still open, saying first when the agent could not run. */
    const blockersStop = (blockers: ReportItem[]) => finish("needs_you", `${agentTrouble ? `The AI agent could not run (${agentTrouble}). ` : ""}${blockers.length} required ${blockers.length === 1 ? "question needs" : "questions need"} you: ${blockers.slice(0, 3).map((b) => b.label.slice(0, 70)).join("; ")}`, "blockers");
    for (let step = 0; step < 12; step++) {
      const here = stepNow() ?? location.pathname;
      if (here !== pageAt) { pageAt = here; repairsHere = 0; }
      // A Workday date is taken only when focus leaves its box, which needs a drawn tab (workdayDateToType): a step with a
      // date to type, or typed and refused, is filled with the tab in front.
      if (ats.id === "workday" && front.hidden() && workdayDateToType(document, repairsHere > 0)) await inFront(front, fill);
      else await fill();
      // Some lists only open on a page Chrome is drawing, and a background tab is not drawn (BambooHR's
      // State). Bring this tab forward once, fill what failed, and give the window back.
      // …and lists that never drew their rows at all: Oracle's dropdowns render on animation frames, which Chrome
      // pauses in a background tab ("The list did not load any options", 30 Oct 2026).
      // Oracle's searches wait on timers Chrome slows there too: Subaru's ZIP code was "not one of the options" (8 Nov 2026).
      const stalled = (i: ReportItem) => i.status === "failed" || (i.status !== "filled" && i.status !== "kept" && (/did not (load|open)|no options/i.test(i.reason ?? "")
        || (ats.id === "oracle" && i.kind === "combobox" && /not one of this list's options|no option matches/i.test(i.reason ?? ""))));
      if (document.visibilityState === "hidden" && state.report?.items.some(stalled)) {
        if (await front.ask(true)) {
          if (!(await waitFor(() => document.visibilityState === "visible", 3000, 100)) && (await front.raise?.())) await waitFor(() => document.visibilityState === "visible", 3000, 100);
          await sleep(300);
          await fill();
          await front.ask(false);
        }
      }
      const report = state.report;
      if (state.phase !== "done" || !report) return finish("failed", state.error || "The form could not be filled", "fill_error");

      await acknowledge(report);
      // Remembered prose was written for another employer ("Why Stripe?"): unattended, it is written afresh for this one
      // rather than pasted. Before the agent, so it is not shown to it as the answer (Socure was offered Sardine's, 8 Nov 2026).
      // Assisted mode shows it to the candidate instead.
      const unattended = job.settings.agent || job.settings.autoDraft;
      if (unattended) {
        for (const i of report.items) {
          if (i.status === "suggested" && i.source === "memory" && i.key === "custom" && !i.options?.length) Object.assign(i, { status: "unanswered", suggestion: undefined, source: undefined });
        }
      }
      let agentStopped = false;
      if (job.settings.agent) agentStopped = (await agentOn()).startsWith("The agent stopped");
      // The built-in drafter backs the agent up: whatever is still open is drafted, with its own checks. Not what the agent
      // decided to leave (unless it could not run), and never a cover letter.
      if (job.settings.autoDraft) {
        const left = new Set(job.settings.agent && !agentStopped ? report.items.filter((i) => i.leftByAgent).map((i) => i.uid) : []);
        await draft({ skip: left, coverLetters: false });
        for (const i of report.items.filter((x) => x.status === "suggested" && x.source === "ai" && x.suggestion)) await insert(i.uid, i.suggestion!);
      }
      retally();
      paint();

      const blockers = report.items.filter((i) => i.required && i.status !== "filled" && i.status !== "kept");
      if (blockers.length) return blockersStop(blockers);
      // The form is on screen but something only the candidate may do sits in it: a password to choose, a notice to accept.
      const gate = detectGate(document, ats.id);
      if (gate && signsIn()) {
        if (gate.kind === "password") { if (!(await inlinePasswords())) return finish("needs_you", "No job-site password is saved in this browser. Add one from the Kestrel toolbar button.", "gate"); }
        else {
          const why = await passGate();
          if (why) return finish("needs_you", why, "gate");
          state.report = undefined;
          await sleep(900);
          continue; // what is behind the account page is filled from the start
        }
      } else if (gate) return finish("needs_you", gate.message, "gate");
      if (captcha()) return finish("needs_you", "Complete the CAPTCHA, then submit", "captcha");

      const btn = advanceButton();
      // A Workday step always ends in Save and Continue or Submit: none yet is a step still drawing, not a finished form
      // (HP, 8 Nov 2026: "Filled. Review it and submit" on a My Information step with nothing filled and no footer).
      // Nor is it one in a tab Chrome is not drawing: 20 runs stopped with no field and no footer after 20 s in a hidden tab
      // (8 Nov 2026). After a few seconds the step is waited for with the tab in front, then filled from the start.
      if (!btn && ats.id === "workday" && stepNow()) {
        const drawn = lastFront = await untilDrawn(() => !!advanceButton() || asksRefresh(), front, { here: 8000, front: 20_000 }, () => settle(document, 800, 6000));
        record({ event: "drawn", step: stepNow(), ...drawn });
        if (asksRefresh()) { if (reloadForWorkday()) return; return finish("needs_you", REFRESH_FAILED, "stuck"); }
        if (!drawn.ready) return finish("needs_you", drawn.fronted && !drawn.shown ? NOT_DRAWN : "The step did not finish loading", "stuck");
        state.report = undefined;
        continue;
      }
      if (!btn && pressedAt && confirmedNow()) return finish("submitted", "", "submitted");
      // No step and nothing to press: Workday has left the application (signed out, or back on its job search), and "Filled.
      // Review it and submit" would send the candidate to a page with nothing to review (Tempus, 8 Nov 2026).
      if (!btn && ats.id === "workday") return finish("needs_you", "Workday left the application: this page is none of its steps (signed out, or back on its job search)", "stuck");
      if (!btn) return finish("ready", "Filled. Review it and submit", "no_button");
      // A button switched off is the form holding out for an answer: the agent is told so once on this page, and the button
      // given a moment to come on (Rippling-style forms switch Next on only when satisfied).
      const unblock = async (b: { el: HTMLElement; kind: string }): Promise<boolean> => {
        if (!job.settings.agent || hintedAt === pageAt || !state.report) return false;
        hintedAt = pageAt;
        const name = (advanceLabel(b.el) || (b.kind === "submit" ? "Submit" : "Next")).slice(0, 40);
        await agentOn(`The form's '${name}' button is switched off: something it requires is still missing. Answer the open fields the record settles, optional ones included.`);
        return !!(await waitFor(() => { const now = advanceButton(); return !!now && !now.disabled && !switchedOff(now.el); }, 6000, 300));
      };
      const openOnPage = () => (state.report?.items ?? report.items).filter((i) => i.status !== "filled" && i.status !== "kept" && i.kind !== "file").sort((a, b) => Number(b.required) - Number(a.required));
      if (btn.disabled) {
        if (await unblock(btn)) continue;
        const open = openOnPage();
        return finish("needs_you", `The form will not let ${btn.kind === "submit" ? "Submit" : "its Next button"} be pressed yet — a required answer is still missing${open.length ? `. It may want: ${open.slice(0, 3).map((i) => i.label.slice(0, 70)).join("; ")}` : ""}`, "disabled");
      }
      if (btn.kind === "submit") {
        if (job.settings.mode !== "auto") return finish("ready", job.settings.holdReason || "Filled and ready. Review it and press Submit", "review");
        // Let uploads and dependent questions settle, then make sure every answer is still in place.
        await settle(document, 800, 6000);
        if (repairsHere === 0) {
          const had = new Set(report.items.filter((i) => i.status === "filled" || i.status === "kept").map((i) => i.uid));
          await fill();
          retally();
          // Questions that appeared since (a follow-up to an answer): the agent's, before anything is called dropped.
          let open = state.report?.items.filter((i) => i.required && i.status !== "filled" && i.status !== "kept") ?? [];
          if (open.some((i) => !had.has(i.uid)) && job.settings.agent && state.report) {
            await acknowledge(state.report);
            await agentOn();
            retally();
            open = state.report?.items.filter((i) => i.required && i.status !== "filled" && i.status !== "kept") ?? [];
          }
          const dropped = open.filter((i) => had.has(i.uid));
          if (dropped.length) return finish("needs_you", `The form would not keep an answer for: ${dropped.slice(0, 3).map((b) => b.label.slice(0, 70)).join("; ")}`, "answer_dropped");
          if (open.length) return blockersStop(open);
        }
        if (state.report) await savePage(state.report);
        if (sameSubmit()) return cameBack();
        sessionStorage.setItem(SUBMITTED, job.run.id);
        pressedAt ??= Date.now();
        const pressing = findAdvanceButton(document)?.el ?? btn.el;
        try { sessionStorage.setItem(PRESS, JSON.stringify({ run: job.run.id, at: pressedAt, path: location.pathname, label: advanceLabel(pressing) } satisfies Press)); } catch { /* storage blocked */ }
        saidBefore = CONFIRMATION.test(pageText());
        snapshotInvalid();
        // The page may not outlive the press (a plain form post loads a new document, a tab can be closed):
        // the service worker is told first, so a run that ends without a word is known to have been sent.
        await send({ type: "autopilot:pressed", at: pressedAt, runId: job.run.id });
        click(pressing);
        const codeAsked = () => codeStep() || otpPromptShowing(document);
        // A refusal is the form's own, with the form still there: an announcement on the page Submit led to is not one
        // (Workday's "Search for Jobs page is loaded", under its "Congratulations!": Tempus, 8 Nov 2026).
        const refused = () => !!formErrors() && !!advanceButton();
        const done = await waitFor(() => confirmedNow() || captcha() || codeAsked() || refused(), 30_000, 300);
        if (done && confirmedNow()) { sessionStorage.removeItem(SUBMITTED); return finish("submitted", "", "submitted"); }
        if (captcha()) return finish("needs_you", "Complete the CAPTCHA to finish submitting", "captcha_after_submit");
        // A code emailed at Submit (Greenhouse's security code) is the site's check against automated applications:
        // Kestrel finds it in Gmail and offers it; the candidate presses "Enter the code" (owner's decision, 30 Oct 2026).
        if (codeAsked()) {
          const found = await offerCode(pressedAt - 5000);
          return finish("needs_you", found ? "The site emailed a security code to finish submitting. Kestrel found it in your Gmail: open this tab and press Enter the code in the Kestrel panel." : "The site emailed you a security code. Enter it in this tab to finish submitting", "code_after_submit");
        }
        // The form itself says something is missing: fill once more (the agent with it, shown each field's error) and try again.
        if (refused() && mayRepair()) { repaired(); redo = refusedFields(); sessionStorage.removeItem(SUBMITTED); await sleep(600); continue; }
        return finish("needs_you", refused() ? `The form reported: ${formErrors()}` : "Submit was pressed but no confirmation appeared — check this tab", refused() ? "errors_after_submit" : "no_confirmation");
      }

      // Multi-step form: move on and fill the next page.
      // iCIMS loads each step as a new page, where this run starts afresh: a step that keeps coming back after its button was
      // pressed (refused by the server) is stopped at the third press, rather than pressed until the run times out.
      if (ats.id === "icims") {
        // The step is known by its fields' names: its heading can be the job's own title on every step.
        const sig = `${job.run.id}|${location.pathname}|${Array.from(document.querySelectorAll("form [name]")).map((e) => e.getAttribute("name")).join(",").slice(0, 400)}`;
        let again = 1;
        try { const last = JSON.parse(sessionStorage.getItem(PRESSED) || "{}") as { sig?: string; n?: number }; if (last.sig === sig) again = (last.n ?? 0) + 1; sessionStorage.setItem(PRESSED, JSON.stringify({ sig, n: again })); } catch { /* storage blocked */ }
        if (again > 2) return finish("needs_you", formErrors() ? `The form reported: ${formErrors()}` : "The site keeps returning to this step after it is submitted", "stuck");
      }
      all.push(...report.items);
      await savePage(report);
      snapshotInvalid();
      const before = stepNow() ?? pageText().slice(0, 400);
      // Nothing on screen either way, in a tab Chrome is not drawing: none of the 11 stuck runs' captures shows Workday's
      // "Errors Found", yet GE HealthCare's was there once its tab was in front (8 Nov 2026). pressNext looks again with
      // the tab in front, waits out a switched-off Save and Continue, and presses again once it can (content/front.ts).
      const at: { press?: typeof press } = {};
      const pressed = await pressNext({
        button: advanceButton, off: switchedOff, step: stepNow, page: () => pageText().slice(0, 400), errors: formErrors, confirmed: confirmedNow, click,
        workday: ats.id === "workday", onPress: (el) => { at.press = { look: look(), el }; saidBefore = CONFIRMATION.test(pageText()); },
      }, front);
      press = at.press;
      if (press) press.fronted = pressed.fronted;
      if (pressed.fronted) lastFront = pressed;
      const moved = pressed.answered;
      record({ event: "advance", step: before.slice(0, 80), to: stepNow(), moved, presses: pressed.presses, off: pressed.off, fronted: pressed.fronted, shown: pressed.shown, errors: formErrors(), press: press?.look, now: moved ? undefined : look() });
      // Never pressed: Workday kept its button switched off, with the tab drawn. It is holding out for an answer it does
      // not have (Thyssenkrupp's follow-up to "authorized to work", 8 Nov 2026): name what is still open on the step.
      if (pressed.off) {
        if (pressed.fronted && !pressed.shown) return finish("needs_you", NOT_DRAWN, "stuck");
        const b = advanceButton();
        if (b && (await unblock(b))) continue;
        const name = (advanceButton()?.el.innerText || "Save and Continue").trim().slice(0, 30);
        const open = report.items.filter((i) => i.status !== "filled" && i.status !== "kept" && i.kind !== "file").sort((a, b) => Number(b.required) - Number(a.required));
        return finish("needs_you", open.length
          ? `Workday kept “${name}” switched off, so this step could not be saved. It may still want an answer to: ${open.slice(0, 3).map((i) => i.label.slice(0, 70)).join("; ")}`
          : `Workday kept “${name}” switched off with every answer on this step in place. Check this tab.`, "disabled");
      }
      // A check the press raised and the page stopped on (an invisible hCaptcha that wants a puzzle solved): the candidate's,
      // never Kestrel's. (One on the next page is met there, before its own button.)
      if (captcha() && (stepNow() ?? pageText().slice(0, 400)) === before) return finish("needs_you", `Complete the CAPTCHA, then press ${(press && advanceLabel(press.el)) || "the form's button"}`, "captcha");
      // The step refused what was there: fill once more, entering again the fields it names (a phone number Workday shows
      // but no longer holds after the phone's country changed: Repligen, 8 Nov 2026), and try again, once.
      if (formErrors() && mayRepair()) { repaired(); redo = refusedFields(); await sleep(400); state.report = undefined; continue; }
      if (!moved || formErrors()) return finish("needs_you", formErrors() ? `The form reported: ${formErrors()}` : pressed.fronted && !pressed.shown ? NOT_DRAWN : "Could not move to the next step", "stuck");
      if (confirmedNow()) return finish("submitted", "", "submitted");
      steps++;
      invalidBefore = null;
      state.report = undefined;
      state.step = stepNow();
      await sleep(700); // let the new step render
    }
    return finish("needs_you", "This form has more steps than Autopilot will walk through unattended", "too_many_steps");
  }

  // ---- a code emailed at Submit: found by Kestrel, entered when the candidate says so -----------------------------

  let offering = false;
  let offered: { otp: string; messageId: string } | null = null;
  let offeredAt = 0;
  /** Finds the code in Gmail and shows it in the panel with "Enter the code". True when one was found. */
  async function offerCode(since: number): Promise<boolean> {
    if (offering) return false;
    offering = true;
    offeredAt = Date.now();
    try {
      mount();
      set({ open: true, otp: { state: "waiting" } });
      const got = await pollOtp(since, "form");
      set({ notice: undefined });
      if (got.otp === null) { set({ otp: { state: "none", reason: got.off ? got.reason : `${got.reason.replace(/\.?$/, ".")} Type the code from the email yourself.` } }); return false; }
      offered = got;
      record({ event: "mail", kind: "code_offered" });
      set({ otp: { state: "found", hint: `${"•".repeat(Math.max(0, got.otp.length - 2))}${got.otp.slice(-2)}` } });
      return true;
    } finally {
      offering = false;
    }
  }
  /** The candidate pressed "Enter the code": type it, press the page's button, and wait for a newer email if it is turned down. */
  async function enterOfferedCode(): Promise<void> {
    const got = offered;
    if (!got) return;
    offered = null;
    set({ otp: { state: "waiting" } });
    const r = await enterOtp(got.otp);
    if (r === "taken") { set({ otp: undefined, notice: "Code entered." }); return; }
    if (r !== "rejected") { set({ otp: { state: "none", reason: r } }); return; }
    blockOtp(got.messageId, got.otp);
    clearOtpFields(document, got.otp.length);
    await offerCode(Number(recall(OTP_ASKED)) || Date.now() - 5 * 60_000);
  }

  // ---- lifecycle ------------------------------------------------------------

  function mount() {
    if (panel) return;
    const style = document.createElement("style");
    style.setAttribute(UI_ATTR, "");
    style.textContent = `
      [${STATUS_ATTR}="filled"] { outline: 2px solid rgba(47,125,79,.5) !important; outline-offset: 1px; }
      [${STATUS_ATTR}="needs_you"], [${STATUS_ATTR}="failed"] { outline: 2px solid rgba(168,106,18,.65) !important; outline-offset: 1px; }
      [${STATUS_ATTR}="suggested"] { outline: 2px dashed rgba(44,95,138,.6) !important; outline-offset: 1px; }
      [data-kestrel-flash] { box-shadow: 0 0 0 4px rgba(196,80,27,.45) !important; transition: box-shadow .2s; }`;
    document.documentElement.append(style);

    panel = new Panel({
      toggle: () => { set({ open: !state.open }); if (state.open && state.phase === "loading") void load().then((ok) => ok && set({ phase: state.report ? "done" : "ready" })); },
      fill: () => void fill(true),
      connect: () => void send({ type: "openApp", path: "/app/extension" }),
      draft: () => void draft(),
      enterCode: () => void enterOfferedCode(),
      insert: (uid, text) => void insert(uid, text),
      dismiss,
      reveal,
      log: (status) => void log(status),
      setContinuous: (on) => { sessionStorage.setItem("kestrel:continuous", on ? "1" : "0"); set({ continuous: on }); },
      setAdvance: (on) => { sessionStorage.setItem("kestrel:advance", on ? "1" : "0"); set({ advance: on }); if (on && state.phase === "done") { advancedFrom = null; void moveOn(); } },
      openApp: (path) => void send({ type: "openApp", path }),
    });
    if (ats.tier === "blocked") state.phase = "blocked";
    paint();
  }

  // Forms appear late in SPAs; keep looking, cheaply. Nothing of ours enters the page until it has
  // finished loading and gone quiet, so we never collide with the site's own hydration.
  let scanTimer: ReturnType<typeof setTimeout> | undefined;
  let pageReady = false;
  let through = false;
  let throughCheck = false;
  let metGate = false;
  /**
   * An employer's account page, met outside Autopilot: for a candidate who has asked Kestrel to sign in
   * for them it is dealt with as soon as it shows, and the form behind it is filled, as each later step
   * of a wizard is. For anyone else the panel says what the page wants, and nothing is typed.
   */
  async function meetGate() {
    if (metGate || apActive || observing()) return;
    metGate = true;
    if (!(await load()) || apActive) return;
    const gate = detectGate(document, ats.id);
    if (!gate || gate.kind === "password") return;
    if (state.boot!.profile.account.signIn !== "yes" || !candidatePage()) return set({ phase: "ready", gate: gate.message });
    set({ open: true, phase: "ready", notice: "Signing in to this employer's site for you…" });
    const why = await passGate();
    set({ notice: undefined, gate: why ?? undefined });
    if (!why && !apActive && (await waitFor(() => looksLikeApplication() && !detectGate(document, ats.id), 20_000, 400))) void fill();
  }
  /**
   * A form the candidate opened themselves (not an Autopilot tab): fill it at once and draft its open
   * questions as suggestions, unless they switched that off. Once per page; Submit stays theirs.
   * Only once the page has answered whether Autopilot owns this tab, so the two never fill together.
   */
  let helloDone = false;
  let autoTried = false;
  async function fillOnOpen() {
    if (autoTried || !helloDone || !pageReady || !panel || apActive || observing()) return;
    if (ats.tier === "blocked" || ats.id === "generic" || !looksLikeApplication() || detectGate(document, ats.id)) return;
    if (window.top !== window && !(window.innerWidth >= 480 && window.innerHeight >= 240)) return;
    autoTried = true;
    // Always on (owner, 30 Oct: the panel's switch was removed after a stray click turned it off in every tab).
    // `fillOnOpenOff` is only for the e2e harness; the old `fillOnOpen: false` a user could set is ignored.
    const v = await chrome.storage.local.get("fillOnOpenOff").catch(() => ({} as Record<string, unknown>));
    if (v.fillOnOpenOff === true) return;
    // Not connected: say nothing until the candidate opens the panel.
    if (!(await load()) || apActive || state.report) return;
    set({ open: true });
    await fill();
    if (state.phase === "done" && !apActive) await draft();
    // Nothing left for the candidate: fold back to the tab so the form's own Submit is not covered.
    const open = (state.report as PanelState["report"])?.items.filter((i) => i.status === "suggested" || i.status === "failed" || i.status === "needs_you" || (i.required && i.status === "unanswered")) ?? [];
    if (state.phase === "done" && !open.length && !state.gate && !state.error) set({ open: false });
  }

  const scan = () => {
    if (pageReady && !panel && (ats.tier === "blocked" ? window.top === window : looksLikeApplication())) mount();
    // A code the site emailed at Submit (Greenhouse's security code), shown in this frame: found in Gmail and offered,
    // once per page; an account page's code is the account step's (passGate), and Autopilot offers its own.
    // Greenhouse's row of 8 boxes reads as an account page's code too, but it sits under the application form (a
    // resume box on screen), where no account step will ever run: that one is offered here (LeoLabs, 8 Nov 2026).
    const notAccountStep = () => {
      const acct = readAccountPage(document, ats.id);
      return !acct || (acct.mode === "code" && deepQueryAll<HTMLInputElement>(document, "input[type='file']").some((f) => !f.closest(`[${UI_ATTR}]`)));
    };
    if (pageReady && !apActive && !passing && !offering && !offeredAt && otpPromptShowing(document) && !detectGate(document, ats.id) && notAccountStep()) {
      void offerCode(Number(recall(OTP_ASKED)) || Date.now() - 5 * 60_000);
    }
    if (pageReady && panel && !autoTried) void fillOnOpen();
    // A sign-in page is not a form (it may be two boxes, or none): it gets the panel on a system Kestrel knows.
    if (pageReady && ats.id !== "generic" && ats.tier !== "blocked" && !apActive && !metGate && (window.top === window || (window.innerWidth >= 480 && window.innerHeight >= 240))) {
      const gate = detectGate(document, ats.id);
      if (gate && gate.kind !== "password") { mount(); void meetGate(); }
    }
    // A form with no account page in front of it: if this tab signed in on the way here, that worked.
    // Only a form that stays a form counts: a sign-in dialog re-drawing its error can look like one for a moment
    // (Workday), and calling that "through" would mark a site where no account exists as one that has one.
    if (pageReady && !through && !throughCheck && panel && ats.tier !== "blocked" && looksLikeApplication() && !detectGate(document, ats.id)) {
      throughCheck = true;
      setTimeout(() => {
        throughCheck = false;
        const stillForm = looksLikeApplication() && !detectGate(document, ats.id) && !readAccountPage(document, ats.id) && !deepQueryAll(document, "input[type='password']").some((b) => !isHidden(b));
        if (!through && stillForm) { through = true; void send({ type: "account:through" }); }
      }, 2500);
    }
  };
  const whenQuiet = () => void settle(document, 500, 4000).then(() => { pageReady = true; scan(); });
  if (document.readyState === "complete") whenQuiet();
  else window.addEventListener("load", whenQuiet, { once: true });
  const observer = new MutationObserver((muts) => {
    if (muts.every((m) => (m.target as Element).closest?.(`[${UI_ATTR}]`))) return;
    clearTimeout(scanTimer);
    scanTimer = setTimeout(() => {
      panel?.ensureAttached();
      scan();
      // Wizards (Workday, Dayforce, Jobvite) swap steps without navigating.
      const step = stepNow();
      // (Mid-fill, the fill itself looks again when it is done: two fills at once would fight over the page.)
      if (panel && step !== state.step && !apActive && state.phase !== "filling") {
        set({ step, report: undefined, phase: state.boot ? "ready" : state.phase, notice: undefined, error: undefined });
        if (state.continuous && state.boot && step) setTimeout(() => void fill(), 500);
      }
      if (panel && state.logged !== "applied" && sessionStorage.getItem("kestrel:submitting") && formGone() && CONFIRMATION.test(document.body?.innerText?.slice(0, 20000) || "")) {
        sessionStorage.removeItem("kestrel:submitting");
        void log("applied");
      }
    }, 700);
  });
  observer.observe(document.documentElement, { childList: true, subtree: true });
  scan();

  // The candidate pressing Submit is the moment their answers are final.
  document.addEventListener("click", (ev) => {
    const btn = (ev.target as Element | null)?.closest?.("button, input[type='submit'], [role='button']") as HTMLElement | null;
    if (!btn || btn.closest(`[${UI_ATTR}]`) || !state.report) return;
    const label = ((btn as HTMLInputElement).value || btn.innerText || btn.getAttribute("aria-label") || "").trim();
    if (!SUBMIT_TEXT.test(label)) return;
    // An "Apply" that opens the form (Rippling's job page) is not the submit: only a button inside a form with fields counts.
    if (/^apply( now)?$/i.test(label) && !(btn.closest("form") && state.report.items.length >= 4)) return;
    // What was applied for, kept for the confirmation page (a fresh document whose title is "Thank you for applying").
    sessionStorage.setItem("kestrel:submitting", JSON.stringify({ title: state.job.title || document.title, company: state.job.company, location: state.job.location, url: location.href }));
    keep(OTP_ASKED, String(Date.now() - 5000));
    void remember();
  }, true);

  // Confirmation pages that load as a fresh document.
  if (sessionStorage.getItem("kestrel:submitting") && (/confirmation|thanks|thank-you|submitted/i.test(location.pathname) || CONFIRMATION.test(document.body?.innerText?.slice(0, 20000) || ""))) {
    let sent: { title?: string; company?: string; location?: string; url?: string } = {};
    try { sent = JSON.parse(sessionStorage.getItem("kestrel:submitting") || "{}") as typeof sent; } catch { /* an older "1" */ }
    sessionStorage.removeItem("kestrel:submitting");
    void send({ type: "logApplication", payload: { url: sent.url || document.referrer || location.href, title: sent.title || state.job.title || document.title, company: sent.company || state.job.company, location: sent.location, ats: ats.id, status: "applied" } });
  }

  // Was this tab opened by Autopilot? If so, take it from here.
  void send({ type: "autopilot:hello", lane: laneName() }).then((r) => {
    helloDone = true;
    if (r.ok && r.data) { autoTried = true; void autopilot(r.data); } // Autopilot's tab, before and after its run
    else void fillOnOpen();
  });
  void chrome.storage.local.remove("fillOnOpen").catch(() => { /* the old switch's value: no longer read */ });

  // "Fill this page" from the toolbar popup on a site we do not auto-run on.
  chrome.runtime.onMessage.addListener((msg: { type?: string }) => {
    if (msg?.type !== "kestrel:open") return;
    if (window.top !== window && !looksLikeApplication()) return;
    mount();
    set({ open: true });
    void load().then((ok) => ok && set({ phase: state.report ? "done" : "ready" }));
  });
}

try {
  main();
} catch (e) {
  console.error("[kestrel] content script failed to start", e);
}
