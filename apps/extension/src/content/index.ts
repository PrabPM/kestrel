import { applyAnswer, collectAnswers, currentStep, detectAts, detectGate, extractJobMeta, runAutofill, type Bridge, type FillReport, type ReportItem } from "../engine";
import { setTracer, type DriverNote } from "../engine/drivers";
import { ID_ATTR, UI_ATTR, click, deepQueryAll, isHidden, setText, settle, sleep, waitFor } from "../engine/dom";
import { findAdvanceButton } from "../engine/advance";
import { findApplyControl, knownApplyControl } from "../engine/open";
import { accountStep, isCandidatePage, readAccountPage, type StepOptions } from "../engine/account";
import { companyExcluder } from "@kestrel/shared";
import { send, type AutopilotJob, type AutopilotResult, type AutopilotStop } from "../messages";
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
const CONFIRMATION = /thank you for applying|thanks for applying|application (has been |was )?(submitted|received|sent)|we('ve| have) received your application|successfully (applied|submitted)/i;

function bridge(): Bridge {
  let seq = 0;
  const call = (op: string, uid: string, extra: Record<string, string>) =>
    new Promise<boolean>((resolve) => {
      const id = `r${Date.now()}_${++seq}`;
      const onRes = (ev: Event) => {
        try {
          const res = JSON.parse((ev as CustomEvent<string>).detail) as { id: string; ok: boolean };
          if (res.id !== id) return;
          done(res.ok);
        } catch { /* not ours */ }
      };
      const done = (ok: boolean) => { document.removeEventListener("kestrel:res", onRes); clearTimeout(timer); resolve(ok); };
      const timer = setTimeout(() => done(false), 400); // no page-world helper in this frame
      document.addEventListener("kestrel:res", onRes);
      document.dispatchEvent(new CustomEvent("kestrel:req", { detail: JSON.stringify({ id, op, uid, ...extra }) }));
    });
  return {
    reactSet: (uid, value) => call("set", uid, { value }),
    reactKey: (uid, key, value) => call("key", uid, { key, value }),
    reactFiles: (uid) => call("files", uid, {}),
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
  const TRACE = sessionStorage.getItem("kestrel:debug") === "1";
  const notes: DriverNote[] = [];
  if (TRACE) setTracer((n) => { notes.push(n); });
  function record(entry: Record<string, unknown>) {
    if (!TRACE) return;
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
    if (resume !== undefined) return resume;
    if (!state.boot?.resume) return (resume = null);
    const r = await send({ type: "resume" });
    if (!r.ok || !r.data) return (resume = null);
    const bytes = Uint8Array.from(atob(r.data.base64), (c) => c.charCodeAt(0));
    return (resume = new File([bytes], r.data.filename, { type: r.data.mime }));
  }

  async function fill(asked = false) {
    if (state.phase === "filling") return;
    // Pressed by the candidate (after correcting a password, say): an earlier attempt at the sign-in no longer counts.
    if (asked) { try { sessionStorage.removeItem(TRIED); } catch { /* storage blocked */ } }
    set({ phase: "filling", error: undefined, notice: undefined });
    if (!(await load())) return;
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
      // The employer's own account page: with the candidate's leave, Kestrel creates the account or signs in,
      // and fills the form that follows. (Autopilot does this itself, in its own order.)
      if (gate && !apActive && !passing && state.boot!.profile.account.signIn === "yes") {
        if (gate.kind === "password") { await inlinePasswords(); set({ gate: undefined }); }
        else {
          const why = await passGate();
          set({ gate: why ?? undefined });
          if (!why && document.contains(document.body)) { await sleep(600); return void fill(); }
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
  async function moveOn() {
    if (!state.advance || apActive || !state.report || !state.step) return;
    const from = state.step;
    if (advancedFrom === from) return; // once per step: if it did not move, the candidate takes it from here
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
    for (const d of res.data.drafts) {
      const item = state.report.items.find((i) => i.uid === d.id);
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
    passing = true;
    try {
      if (!state.boot && !(await load())) return "Kestrel is not connected to your account.";
      const p = state.boot!.profile;
      if (!candidatePage()) return detectGate(document, ats.id)?.message ?? null;
      for (let move = 0; move < 6; move++) {
        const gate = detectGate(document, ats.id);
        if (!gate || gate.kind === "password") return null;
        if (p.account.signIn !== "yes") return gate.message;
        if (gate.kind === "bot_check" || captcha()) return "This site is checking that you are a person. Complete the check yourself, then press Try again.";
        const page = readAccountPage(document, ats.id);
        if (!page) return gate.message;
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
        record({ event: "account", mode: page.mode, did: r.ok ? r.did : "stopped", reason: r.ok ? undefined : r.reason });
        if (!r.ok) return r.reason;
        if (r.did === "signed_in" || r.did === "created") void send({ type: "account:known" });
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
  async function autopilot(job: AutopilotJob) {
    apActive = true;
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
      await send({
        type: "autopilot:result",
        payload: { state: result, reason, url: location.href, stop, pressedAt, steps, opened: sessionStorage.getItem(OPENED) === job.run.id || undefined, receipt: all.length ? { ats: ats.id, stats, items: all.map((i) => ({ label: i.label, status: i.status, value: i.value, source: i.source, reason: i.reason, key: i.key, kind: i.kind, required: i.required || undefined, options: i.status === "filled" || i.status === "kept" ? undefined : i.options?.slice(0, 14) })) } : undefined },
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
      const report = state.report;
      if (state.phase !== "done" || !report) return finish("failed", state.error || "The form could not be filled", "fill_error");

      if (job.settings.acceptConsent) {
        // Only plain acknowledgements ("I have read…", "information is accurate"); legal questions stay untouched.
        for (const i of report.items.filter((x) => x.status === "needs_you" && x.key === "acknowledgement")) {
          const r = await applyAnswer(document, i.uid, i.kind === "checkbox" ? "checked" : "yes", br, "acknowledgement");
          if (r.ok) Object.assign(i, { status: "filled", value: r.shown, source: "profile", reason: "Acknowledged under your Autopilot rules" });
        }
      }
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
        if (job.settings.mode !== "auto") return finish("ready", "Filled and ready. Review it and press Submit", "review");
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
        const done = await waitFor(() => confirmed() || captcha() || codeStep() || !!formErrors(), 30_000, 300);
        if (done && confirmed()) { sessionStorage.removeItem(SUBMITTED); return finish("submitted", "", "submitted"); }
        if (captcha()) return finish("needs_you", "Complete the CAPTCHA to finish submitting", "captcha_after_submit");
        if (codeStep()) return finish("needs_you", "The site emailed you a security code. Enter it in this tab to finish submitting", "code_after_submit");
        // The form itself says something is missing: fill once more and try again, once.
        if (formErrors() && repairs++ < 1) { sessionStorage.removeItem(SUBMITTED); await sleep(600); continue; }
        return finish("needs_you", formErrors() ? `The form reported: ${formErrors()}` : "Submit was pressed but no confirmation appeared — check this tab", formErrors() ? "errors_after_submit" : "no_confirmation");
      }

      // Multi-step form: move on and fill the next page.
      all.push(...report.items);
      const before = stepNow() ?? pageText().slice(0, 400);
      click(btn.el);
      const moved = await waitFor(() => (stepNow() ?? pageText().slice(0, 400)) !== before || confirmed() || !!formErrors(), 15_000, 300);
      if (!moved || formErrors()) return finish("needs_you", formErrors() ? `The form reported: ${formErrors()}` : "Could not move to the next step", "stuck");
      if (confirmed()) return finish("submitted", "", "submitted");
      steps++;
      state.report = undefined;
      state.step = stepNow();
      await sleep(700); // let the new step render
    }
    return finish("needs_you", "This form has more steps than Autopilot will walk through unattended", "too_many_steps");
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
  let metGate = false;
  /**
   * An employer's account page, met outside Autopilot: for a candidate who has asked Kestrel to sign in
   * for them it is dealt with as soon as it shows, and the form behind it is filled, as each later step
   * of a wizard is. For anyone else the panel says what the page wants, and nothing is typed.
   */
  async function meetGate() {
    if (metGate || apActive) return;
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
  const scan = () => {
    if (pageReady && !panel && (ats.tier === "blocked" ? window.top === window : looksLikeApplication())) mount();
    // A sign-in page is not a form (it may be two boxes, or none): it gets the panel on a system Kestrel knows.
    if (pageReady && ats.id !== "generic" && ats.tier !== "blocked" && !apActive && !metGate && (window.top === window || (window.innerWidth >= 480 && window.innerHeight >= 240))) {
      const gate = detectGate(document, ats.id);
      if (gate && gate.kind !== "password") { mount(); void meetGate(); }
    }
    // A form with no account page in front of it: if this tab signed in on the way here, that worked.
    if (pageReady && !through && panel && ats.tier !== "blocked" && looksLikeApplication() && !detectGate(document, ats.id)) { through = true; void send({ type: "account:through" }); }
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
      if (panel && step !== state.step && !apActive) {
        set({ step, report: undefined, phase: state.boot ? "ready" : state.phase, notice: undefined, error: undefined });
        if (state.continuous && state.boot && step) setTimeout(() => void fill(), 500);
      }
      if (panel && state.logged !== "applied" && sessionStorage.getItem("kestrel:submitting") && CONFIRMATION.test(document.body?.innerText?.slice(0, 20000) || "")) {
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
    sessionStorage.setItem("kestrel:submitting", "1");
    void remember();
  }, true);

  // Confirmation pages that load as a fresh document.
  if (sessionStorage.getItem("kestrel:submitting") && (/confirmation|thanks|thank-you|submitted/i.test(location.pathname) || CONFIRMATION.test(document.body?.innerText?.slice(0, 20000) || ""))) {
    sessionStorage.removeItem("kestrel:submitting");
    void send({ type: "logApplication", payload: { url: document.referrer || location.href, title: state.job.title || document.title, company: state.job.company, ats: ats.id, status: "applied" } });
  }

  // Was this tab opened by Autopilot? If so, take it from here.
  void send({ type: "autopilot:hello" }).then((r) => { if (r.ok && r.data) void autopilot(r.data); });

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
