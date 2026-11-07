import type { AgentActionResult, AgentObservation } from "@kestrel/shared";
import { applyAnswer, collectAnswers, currentStep, detectAts, detectGate, extractJobMeta, runAutofill, type Bridge, type FillReport, type ReportItem } from "../engine";
import { setTracer, type DriverNote } from "../engine/drivers";
import { ID_ATTR, UI_ATTR, click, deepQueryAll, isHidden, setText, setWait, settle, sleep, waitFor } from "../engine/dom";
import { findAdvanceButton } from "../engine/advance";
import { discoverFields } from "../engine/discover";
import { INVALID_OTP_PATTERN, clearOtpFields, fillOtp, findOtpSubmitButton, findVisibleOtpField, getOtpCompanyHints, hasInvalidOtpText, otpPromptShowing } from "../engine/otp-page";
import { findApplyControl, knownApplyControl } from "../engine/open";
import { AWAITING, REDRAWN, VERIFY_FIRST, accountStep, enterCode, isCandidatePage, readAccountPage, type AccountPage, type StepOptions } from "../engine/account";
import { safeVerificationLink } from "../engine/mail";
import { companyExcluder } from "@kestrel/shared";
import { send, type AutopilotJob, type AutopilotResult, type AutopilotStop, type FormCapture } from "../messages";
import { Panel, type PanelState } from "./panel";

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
const CONFIRMATION = /thank you for applying|thanks for applying|application (has been |was )?(submitted|received|sent)|we('ve| have) received your application|successfully (applied|submitted)/i;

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
  const controls = deepQueryAll<HTMLInputElement>(document, "input:not([type='hidden']):not([type='submit']):not([type='button']):not([type='search']), textarea, select").filter((c) => !c.closest(`[${UI_ATTR}]`));
  if (controls.length < 3) return false;
  if (controls.some((c) => c.type === "file")) return true;
  const hay = controls.map((c) => `${c.name} ${c.id} ${c.type} ${c.getAttribute("autocomplete") || ""} ${c.getAttribute("aria-label") || ""} ${c.placeholder || ""}`).join(" | ").toLowerCase();
  const labels = Array.from(document.querySelectorAll("label")).slice(0, 120).map((l) => l.textContent || "").join(" | ").toLowerCase();
  return /first.?name|full.?name|legal name|\bname\b|e-?mail|resume|\bcv\b/.test(`${hay} | ${labels}`);
}

function main() {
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
        doc: document, profile: state.boot!.profile, answers: state.boot!.answers, company: state.job.company, jobLocation: state.job.location,
        resume: await getResume(), bridge: br, onItem: mark,
      });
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

  async function draft() {
    if (!state.report || state.drafting) return;
    // The step the drafts are for: on a wizard the page can move on while they are written (Workday's Next),
    // and the report is cleared then. Late drafts are for a step that is gone, so they are dropped.
    const report = state.report;
    // Employer questions, and a cover letter asked for as text (one attached as a file is the candidate's own document).
    const targets = state.report.items.filter((i) => i.status === "unanswered" && (i.key === "custom" || (i.key === "cover_letter" && (i.kind === "textarea" || i.kind === "text"))) && !i.sensitive && i.kind !== "checkbox_group" && i.kind !== "file");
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
    const items = collectAnswers(document, state.report).map((a) => {
      const item = state.report!.items.find((i) => i.label === a.question);
      return { ...a, source: item && acceptedAi.has(item.uid) ? "ai_accepted" as const : "user" as const };
    });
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

  // ---- an emailed one-time code: the owner's older extension's rules (engine/otp.ts, engine/otp-page.ts) ----------
  const OTP_POLL_MS = 4_000;
  const OTP_POLLS = 12;
  const OTP_BLOCK = "kestrel:otpBlocked";
  const OTP_ASKED = "kestrel:otpAsked";
  const normCode = (c: string) => c.replace(/[\s-]+/g, "").toLowerCase();
  /** The employer Autopilot is applying to, as its queue names it: the surest name there is. */
  let apCompany = "";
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
  type OtpGot = { otp: string; messageId: string } | { otp: null; reason: string; off?: boolean };
  /**
   * Asks Gmail for the code every 4 s, 12 times (about 48 s), never longer. Only messages since `since` count
   * (the moment the site was asked); a message read once is not read again; a code this page turned down is skipped.
   */
  async function pollOtp(since: number): Promise<OtpGot> {
    const hints = otpHints();
    if (!hints.length) return { otp: null, reason: "Kestrel could not tell which employer this code is for, so it did not read your mail." };
    const blocked = otpBlocked();
    const skip = [...blocked.ids, ...mailUsed()];
    let reason = "No code email for this application has arrived yet.";
    for (let attempt = 1; attempt <= OTP_POLLS; attempt++) {
      if (attempt > 1) await sleep(OTP_POLL_MS);
      set({ notice: `Waiting for the code in your Gmail… (${attempt}/${OTP_POLLS})` });
      const r = await send({ type: "otp:get", companyHints: hints, ignoreMessageIds: skip, baselineTimestamp: since });
      if (!r.ok) return { otp: null, reason: r.error };
      const d = r.data;
      for (const id of d.seenMessageIds) if (!skip.includes(id)) skip.push(id);
      if (d.otp === null) { if (d.off) return { otp: null, reason: d.reason, off: true }; reason = d.reason; continue; }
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
  async function verifyByMail(page: AccountPage): Promise<string | null> {
    // This tab never asked the site for a message (no account made, no email given here), yet the site is waiting on
    // one: it was sent for an account made on an earlier try. A link is good for a day (Workday), so look back that
    // far; a code is not (Oracle's last ten minutes), so for a code page only the last quarter of an hour counts.
    const earlier = !recall(MAIL_SINCE) && (page.mode !== "code" || VERIFY_FIRST.test(page.error));
    const since = earlier ? Date.now() - 24 * 3600_000 : Number(recall(MAIL_SINCE)) || Date.now() - 15 * 60_000;
    // A page with a box for the code: the owner's older extension's reader and its rhythm (engine/otp.ts).
    if (page.mode === "code") return codeByMail(since, page);
    const window = earlier ? 25 * 3600_000 : undefined;
    const used = mailUsed();
    // The employer's own name (never the applicant system's: every Oracle employer's mail says "Oracle").
    // The page's own names too (title, logo, "application to X"): a code is only ever taken from a message that names the employer.
    const names = [state.job.company, extractJobMeta(document, ats).company, ats.id === "workday" ? location.hostname.split(".")[0] : "", ...otpHints()].filter((n): n is string => !!n && n.length >= 3 && !/^(oracle|workday|icims|taleo)$/i.test(n));
    set({ notice: "Waiting for the verification email in your Gmail…" });
    for (const until = Date.now() + MAIL_WAIT_MS; Date.now() < until; await sleep(4000)) {
      const r = await send({ type: "mail:find", since, used, names, window });
      if (!r.ok) return AWAITING;
      if (r.data.status === "off") return r.data.reason;
      if (r.data.status === "waiting") continue;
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
      if (!safeVerificationLink(v.url, location.hostname)) return AWAITING;
      // The site's own confirmation address: opened in this tab. The page it leads to signs in and carries on.
      location.assign(v.url);
      await sleep(20_000);
      return "The confirmation link in your email did not open. Open it yourself, then press Try again.";
    }
    return "The site's confirmation email has not arrived in your Gmail yet. When it does, open it (or type its code here), then press Try again.";
  }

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
      if (!candidatePage()) return detectGate(document, ats.id)?.message ?? null;
      let mailAfterCreate = false;
      // Workday's Create Account and Sign In do nothing in a tab Chrome is not drawing (Autopilot's background tab):
      // the same steps went through with the tab in front (CSI, 30 Oct 2026). Bring it forward for the account step.
      let fronted = false;
      if (apActive && document.visibilityState === "hidden" && readAccountPage(document, ats.id)) {
        const front = await send({ type: "autopilot:front", on: true });
        fronted = !!(front.ok && front.data);
        if (fronted) {
          await waitFor(() => document.visibilityState === "visible", 3000, 100);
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
        if (!page) { record({ event: "account", mode: "unreadable", did: "stopped", gate: gate.kind }); return gate.message; }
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
          firstName: p.basics.firstName, lastName: p.basics.lastName, phone: p.basics.phone,
        }, { mayAgree: p.standing.acknowledge === "yes", tried, known: !!held?.known });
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
        if (!r.ok && page.mode === "sign_in" && tried.signIn && held?.known && !tried.create) void send({ type: "account:forget" });
        // Refused at sign-in just after this tab made the account: many Workday tenants answer an unconfirmed account
        // with the same "wrong email or password" as a missing one (BD, Clearesult, WK, 30 Oct 2026). The activation
        // email is the way in: look for it once, open it, and sign in again.
        if (!r.ok && page.mode === "sign_in" && tried.signIn && tried.create && !tried.createRefused && !mailAfterCreate) {
          mailAfterCreate = true;
          record({ event: "account", mode: page.mode, did: "verify_after_create" });
          const why = await verifyByMail({ ...page, awaitingEmail: true });
          set({ notice: undefined });
          if (why) return why;
          tried.signIn = false;
          try { sessionStorage.setItem(TRIED, JSON.stringify(tried)); } catch { /* as above */ }
          await settle(document, 500, 3000);
          continue;
        }
        if (!r.ok) return r.reason;
        if (r.did === "signed_in" || r.did === "created" || r.did === "created_again") void send({ type: "account:known" });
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
      return detectGate(document, ats.id)?.message ?? null;
      } finally {
        // Give the candidate's window back once the account step is over, however it ended.
        if (fronted) void send({ type: "autopilot:front", on: false });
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
  const confirmed = () => !!document.querySelector("[data-automation-id='confirmationPage'], #application_confirmation, .application-confirmation") || CONFIRMATION.test(pageText());
  // Alerts also announce good news ("resume.pdf successfully uploaded"): only what reads as a problem counts.
  const formErrors = () => Array.from(document.querySelectorAll<HTMLElement>("[data-automation-id='errorMessage'], [data-automation-id='errorBanner'], [role='alert'], .error-message, .errors")).filter(shown).map((e) => e.innerText.trim()).filter((t) => t && !/success|uploaded|saved\b|added\b/i.test(t)).join(" ").slice(0, 240);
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
  }) || captchaBox();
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
  async function agentPass(allowConsent: boolean, application: string): Promise<string> {
    const report = state.report;
    if (!report) return "";
    const open = () => report.items.filter((i) => i.status !== "filled" && i.status !== "kept" && i.kind !== "file");
    if (!open().length && !formErrors()) return "";
    let session: string | undefined;
    let results: AgentActionResult[] | undefined;
    for (let round = 0; round < 8; round++) {
      const observation: AgentObservation = {
        url: location.href, step: stepNow(), errors: formErrors() || undefined,
        fields: report.items.filter((i) => i.kind !== "file").map((i) => ({
          uid: i.uid, label: i.label, kind: i.kind, required: i.required, status: i.status,
          value: i.value, options: i.options, maxLength: i.maxLength, section: i.section,
          reason: i.suggestion ? `Suggested from the candidate's past answers: ${i.suggestion}` : i.reason,
          sensitive: i.sensitive || undefined, consent: i.key === "acknowledgement" || undefined,
        })),
      };
      const res = await send({ type: "agent:step", payload: { session, job: { title: state.job.title, company: state.job.company, description: state.job.description, url: state.job.url }, observation, results, allowConsent, application } });
      if (!res.ok) { record({ event: "agent", error: res.error }); return `The agent stopped: ${res.error}`; }
      const out = res.data;
      session = out.session;
      results = [];
      for (const a of out.actions) {
        const item = report.items.find((i) => i.uid === a.uid);
        if (!item) { results.push({ id: a.id, ok: false, reason: "That field is gone from the page" }); continue; }
        if (a.tool === "leave") {
          Object.assign(item, { status: item.status === "failed" ? "failed" : "unanswered", reason: a.reason });
          results.push({ id: a.id, ok: true });
          continue;
        }
        const answer = a.tool === "check" ? (a.checked ? "checked" : "unchecked") : item.kind === "checkbox_group" ? a.value.split(/\s*\|\s*/).join("; ") : a.value;
        let r = await applyAnswer(document, a.uid, answer, br, item.key);
        if (a.tool === "fill" && item.kind === "multiselect" && a.value.includes(" | ")) {
          for (const part of a.value.split(/\s*\|\s*/)) r = await applyAnswer(document, a.uid, part, br, item.key);
        }
        if (r.ok) {
          acceptedAi.add(a.uid);
          Object.assign(item, { status: "filled", value: r.shown, source: "ai", suggestion: undefined, reason: "Answered by the agent" });
          mark(item);
        } else Object.assign(item, { reason: r.reason });
        results.push({ id: a.id, ok: r.ok, shown: r.ok ? r.shown : undefined, reason: r.ok ? undefined : r.reason });
      }
      retally();
      paint();
      record({ event: "agent", round, model: out.model, actions: out.actions.length, done: out.done, turns: out.turns, usage: out.usage });
      if (out.done) return out.summary ?? "";
      if (!out.actions.length && round > 0) return "";
      await sleep(300); // dependent questions appear once an answer is in
      if (state.report === report) {
        // Fields that appeared because of an answer join the report, as the built-in filler sees them.
        const again = await runAutofill({ doc: document, profile: state.boot!.profile, answers: state.boot!.answers, company: state.job.company, jobLocation: state.job.location, bridge: br, write: false }).catch(() => null);
        for (const it of again?.items ?? []) if (!report.items.some((i) => i.uid === it.uid)) report.items.push(it);
      }
    }
    return "";
  }

  async function autopilot(job: AutopilotJob) {
    apActive = true;
    apCompany = job.run.company || "";
    const SUBMITTED = "kestrel:ap-submitted";
    const OPENED = "kestrel:ap-opened";
    const all: ReportItem[] = [];
    let steps = 0;
    let pressedAt: number | undefined;
    const finish = async (result: AutopilotResult["state"], reason: string, stop: AutopilotStop) => {
      apActive = false;
      if (state.report) for (const i of state.report.items) if (!all.includes(i)) all.push(i);
      const stats = { total: all.length, filled: 0, kept: 0, needsYou: 0, suggested: 0, unanswered: 0, failed: 0 };
      for (const i of all) stats[i.status === "needs_you" ? "needsYou" : i.status]++;
      set({ notice: result === "submitted" ? "Autopilot submitted this application." : result === "ready" ? "Autopilot filled this application. Review it and press Submit." : `Autopilot stopped: ${reason}`, logged: result === "submitted" ? "applied" : state.logged });
      const capture: FormCapture | undefined = result === "submitted" || result === "skipped" ? undefined : {
        ats: ats.id, url: `${location.origin}${location.pathname}`, title: document.title.slice(0, 200), step: stepNow(), errors: formErrors(),
        buttons: Array.from(document.querySelectorAll<HTMLElement>("button, [role='button'], input[type='submit']")).filter(shown).map((b) => (b.innerText || (b as HTMLInputElement).value || b.getAttribute("aria-label") || "").trim().slice(0, 60)).filter(Boolean).slice(0, 25),
        fields: all.map((i) => ({ label: i.label.slice(0, 200), kind: i.kind, key: i.key, required: i.required, status: i.status, reason: i.reason?.slice(0, 200), options: i.options?.slice(0, 30), section: i.section })),
        extension: chrome.runtime.getManifest().version,
      };
      await send({
        type: "autopilot:result",
        payload: { state: result, reason, url: location.href, stop, pressedAt, steps, capture, opened: sessionStorage.getItem(OPENED) === job.run.id || undefined, receipt: all.length ? { ats: ats.id, stats, items: all.map((i) => ({ label: i.label, status: i.status, value: i.value, source: i.source, reason: i.reason, key: i.key, kind: i.kind, required: i.required || undefined, options: i.status === "filled" || i.status === "kept" ? undefined : i.options?.slice(0, 14) })) } : undefined },
      });
    };

    // A fresh document right after our Submit click is the confirmation page.
    if (sessionStorage.getItem(SUBMITTED) === job.run.id && (confirmed() || /confirm|thank|success|submitted/i.test(location.pathname))) {
      sessionStorage.removeItem(SUBMITTED);
      mount();
      return finish("submitted", "", "submitted");
    }

    await waitFor(() => pageReady, 8000, 100);
    // Before anything is typed or any account is made: is this an employer the candidate has ruled out? The
    // queue checks the name it was given; this checks the names the page itself goes by (a posting can be
    // listed without one, or lead somewhere else).
    if (window.top === window && (await load())) {
      const ruledOut = companyExcluder(state.boot!.profile.preferences.excludeCompanies);
      const names = [job.run.company, extractJobMeta(document, ats).company, ats.id === "workday" ? location.hostname.split(".")[0] : ""];
      if (names.some((n) => !!n && ruledOut(n))) { mount(); return finish("skipped", "This employer is on your excluded list.", "excluded"); }
    }
    const signsIn = () => state.boot?.profile.account.signIn === "yes";
    // An account page can look like a short form (an email, two passwords, a box to tick): it is not one.
    const formShowing = () => looksLikeApplication() && !(detectGate(document, ats.id) && detectGate(document, ats.id)!.kind !== "password");
    // A posting that shows its system's own Apply button is not going to grow a form by waiting: a few seconds, then press it.
    const opened = Date.now();
    let found = await waitFor(() => formShowing() || !!detectGate(document, ats.id) || (Date.now() - opened > 4000 && !!knownApplyControl(document, ats.id)), 20_000, 500) && formShowing();
    const framed = () => !!document.querySelector("iframe[src*='greenhouse'], iframe[id*='grnhse'], iframe[src*='lever.co'], iframe[src*='ashbyhq'], iframe[src*='icims'], iframe[src*='workable']");
    // The posting without its form: press the posting's own Apply, once, and look again. Where that
    // loads another page, the script there picks the run up from the start. Some systems draw the whole
    // posting inside a frame of their own (iCIMS): there the frame holds the button, and presses it.
    const ownFrame = window.top !== window && ats.id !== "generic" && window.innerWidth >= 480 && window.innerHeight >= 240;
    if (!found && (window.top === window ? !framed() : ownFrame) && !detectGate(document, ats.id) && sessionStorage.getItem(OPENED) !== job.run.id) {
      const apply = findApplyControl(document, ats.id);
      if (apply) {
        sessionStorage.setItem(OPENED, job.run.id);
        click(apply);
        found = await waitFor(() => formShowing() || !!detectGate(document, ats.id), 20_000, 500) && formShowing();
      }
    }
    if (!found) {
      // A sign-in, an email check or a bot check is dealt with, or reported, by whichever frame shows it.
      const wall = detectGate(document, ats.id);
      if (wall && (window.top === window || ownFrame)) {
        mount();
        await load();
        const why = signsIn() ? await passGate() : wall.message;
        if (why) return finish("needs_you", why, "gate");
        // Through. The form may be on this page now, or on the one this just led to (whose script takes over).
        found = await waitFor(() => formShowing(), 30_000, 500);
        if (found) await settle(document, 800, 6000);
        if (!found) {
          const apply = sessionStorage.getItem(OPENED) !== job.run.id ? findApplyControl(document, ats.id) : null;
          if (apply) { sessionStorage.setItem(OPENED, job.run.id); click(apply); found = await waitFor(() => formShowing(), 20_000, 500); }
        }
      }
    }
    if (!found) {
      const wall = detectGate(document, ats.id);
      if (wall && (window.top === window || ownFrame)) { mount(); return finish("needs_you", wall.message, "gate"); }
      if (window.top !== window) { apActive = false; return; } // another frame may hold the form
      if (framed()) {
        // …and if none does, say so rather than leave the run to time out: ask again whether it is still open.
        await sleep(40_000);
        const still = await send({ type: "autopilot:hello" });
        if (!(still.ok && still.data && still.data.run.id === job.run.id)) { apActive = false; return; }
      }
      mount();
      if (confirmed()) return finish("submitted", "", "submitted");
      return finish("failed", "No application form was found on this page", "no_form");
    }
    mount();
    set({ open: true, notice: `Autopilot is applying to ${job.run.title}.` });

    let repairs = 0;
    for (let step = 0; step < 12; step++) {
      await fill();
      // Some lists only open on a page Chrome is drawing, and a background tab is not drawn (BambooHR's
      // State). Bring this tab forward once, fill what failed, and give the window back.
      // …and lists that never drew their rows at all: Oracle's dropdowns render on animation frames, which Chrome
      // pauses in a background tab ("The list did not load any options", 30 Oct 2026).
      const stalled = (i: ReportItem) => i.status === "failed" || (i.status !== "filled" && i.status !== "kept" && /did not (load|open)|no options/i.test(i.reason ?? ""));
      if (document.visibilityState === "hidden" && state.report?.items.some(stalled)) {
        const front = await send({ type: "autopilot:front", on: true });
        if (front.ok && front.data) {
          await waitFor(() => document.visibilityState === "visible", 3000, 100);
          await sleep(300);
          await fill();
          await send({ type: "autopilot:front", on: false });
        }
      }
      const report = state.report;
      if (state.phase !== "done" || !report) return finish("failed", state.error || "The form could not be filled", "fill_error");

      if (job.settings.acceptConsent) {
        // Only plain acknowledgements ("I have read…", "information is accurate"); legal questions stay untouched.
        for (const i of report.items.filter((x) => x.status === "needs_you" && x.key === "acknowledgement")) {
          const r = await applyAnswer(document, i.uid, i.kind === "checkbox" ? "checked" : "yes", br, "acknowledgement");
          if (r.ok) Object.assign(i, { status: "filled", value: r.shown, source: "profile", reason: "Acknowledged under your Autopilot rules" });
        }
      }
      if (job.settings.agent) {
        const said = await agentPass(job.settings.acceptConsent, `run:${job.run.id}`);
        if (said) set({ notice: said });
      }
      // The built-in drafter backs the agent up: whatever is still open is drafted, with its own checks.
      if (job.settings.autoDraft) {
        // Remembered prose was written for another employer ("Why Stripe?"): unattended, it is drafted
        // afresh for this one rather than pasted. Assisted mode shows it to the candidate instead.
        for (const i of report.items) {
          if (i.status === "suggested" && i.source === "memory" && i.key === "custom" && !i.options?.length) Object.assign(i, { status: "unanswered", suggestion: undefined, source: undefined });
        }
        await draft();
        for (const i of report.items.filter((x) => x.status === "suggested" && x.source === "ai" && x.suggestion)) await insert(i.uid, i.suggestion!);
      }
      retally();
      paint();

      const blockers = report.items.filter((i) => i.required && i.status !== "filled" && i.status !== "kept");
      if (blockers.length) return finish("needs_you", `${blockers.length} required ${blockers.length === 1 ? "question needs" : "questions need"} you: ${blockers.slice(0, 3).map((b) => b.label.slice(0, 70)).join("; ")}`, "blockers");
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
      if (!btn) return finish("ready", "Filled. Review it and submit", "no_button");
      if (btn.disabled) return finish("needs_you", "The form will not let Submit be pressed yet — a required answer is still missing", "disabled");
      if (btn.kind === "submit") {
        if (job.settings.mode !== "auto") return finish("ready", job.settings.holdReason || "Filled and ready. Review it and press Submit", "review");
        // Let uploads and dependent questions settle, then make sure every answer is still in place.
        await settle(document, 800, 6000);
        if (repairs === 0) { await fill(); retally(); }
        const reopened = state.report?.items.filter((i) => i.required && i.status !== "filled" && i.status !== "kept") ?? [];
        if (reopened.length) return finish("needs_you", `The form would not keep an answer for: ${reopened.slice(0, 3).map((b) => b.label.slice(0, 70)).join("; ")}`, "answer_dropped");
        sessionStorage.setItem(SUBMITTED, job.run.id);
        pressedAt ??= Date.now();
        // The page may not outlive the press (a plain form post loads a new document, a tab can be closed):
        // the service worker is told first, so a run that ends without a word is known to have been sent.
        await send({ type: "autopilot:pressed", at: pressedAt });
        click(findAdvanceButton(document)?.el ?? btn.el);
        const codeAsked = () => codeStep() || otpPromptShowing(document);
        const done = await waitFor(() => confirmed() || captcha() || codeAsked() || !!formErrors(), 30_000, 300);
        if (done && confirmed()) { sessionStorage.removeItem(SUBMITTED); return finish("submitted", "", "submitted"); }
        if (captcha()) return finish("needs_you", "Complete the CAPTCHA to finish submitting", "captcha_after_submit");
        // A code emailed at Submit (Greenhouse's security code) is the site's check against automated applications:
        // Kestrel finds it in Gmail and offers it; the candidate presses "Enter the code" (owner's decision, 30 Oct 2026).
        if (codeAsked()) {
          const found = await offerCode(pressedAt - 5000);
          return finish("needs_you", found ? "The site emailed a security code to finish submitting. Kestrel found it in your Gmail: open this tab and press Enter the code in the Kestrel panel." : "The site emailed you a security code. Enter it in this tab to finish submitting", "code_after_submit");
        }
        // The form itself says something is missing: fill once more and try again, once.
        if (formErrors() && repairs++ < 1) { sessionStorage.removeItem(SUBMITTED); await sleep(600); continue; }
        return finish("needs_you", formErrors() ? `The form reported: ${formErrors()}` : "Submit was pressed but no confirmation appeared — check this tab", formErrors() ? "errors_after_submit" : "no_confirmation");
      }

      // Multi-step form: move on and fill the next page.
      all.push(...report.items);
      const before = stepNow() ?? pageText().slice(0, 400);
      click(btn.el);
      const moved = await waitFor(() => (stepNow() ?? pageText().slice(0, 400)) !== before || confirmed() || !!formErrors(), 15_000, 300);
      if (formErrors() && job.settings.agent && repairs++ < 1) { await sleep(400); state.report = undefined; continue; }
      if (!moved || formErrors()) return finish("needs_you", formErrors() ? `The form reported: ${formErrors()}` : "Could not move to the next step", "stuck");
      if (confirmed()) return finish("submitted", "", "submitted");
      steps++;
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
      const got = await pollOtp(since);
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
    if (pageReady && !apActive && !passing && !offering && !offeredAt && otpPromptShowing(document) && !detectGate(document, ats.id) && !readAccountPage(document, ats.id)) {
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
  void send({ type: "autopilot:hello" }).then((r) => {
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
