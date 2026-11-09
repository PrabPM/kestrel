import type { Place } from "./place";
import type { AgentStepRequest, AgentStepResponse, Bootstrap, DraftRequest, DraftResponse, LogApplicationRequest, SaveAnswersRequest } from "@kestrel/shared";
import type { Verification } from "./engine/mail";
import type { MailCheck, MailStatus } from "./gmail";

/** Messages handled by the service worker. Content scripts never talk to the API directly. */
export type Request =
  | { type: "status" }
  | { type: "connect"; token: string; apiBase: string }
  | { type: "disconnect" }
  | { type: "bootstrap"; force?: boolean }
  | { type: "resume" }
  | { type: "draft"; payload: DraftRequest }
  /** One step of the application agent: the page as it is, and what happened to the last step's actions. */
  | { type: "agent:step"; payload: AgentStepRequest }
  | { type: "saveAnswers"; payload: SaveAnswersRequest }
  | { type: "logApplication"; payload: LogApplicationRequest }
  | { type: "openApp"; path?: string }
  /** `here`: run in the Kestrel tab that asked, each application shown in a frame on its Autopilot page (no new tabs). */
  | { type: "autopilot:start"; here?: boolean }
  | { type: "autopilot:stop" }
  /** From Kestrel's page: bring forward the tab an application is being filled in (one that cannot be shown in a frame). */
  | { type: "autopilot:show"; runId?: string }
  | { type: "autopilot:status" }
  /**
   * A tab asks whether Autopilot opened it, and if so what to do. `lane`: the run a frame on the Autopilot page was
   * opened for (its frame's name), since several applications can show there side by side.
   */
  | { type: "autopilot:hello"; lane?: string }
  /** Wake me in `ms`: timers in a background tab are throttled, the service worker's are not. */
  | { type: "wait"; ms: number }
  /** Autopilot's tab asks to be shown (on) while it retries a control that only works on a drawn page, then gives the window back (off). */
  | { type: "autopilot:front"; on: boolean; place?: Place; raise?: boolean }
  | { type: "dev:reload" }
  | { type: "trace:add"; entry: Record<string, unknown> }
  | { type: "dev:trace"; action: "on" | "off" | "read" | "clear" }
  /** The tab is about to press Submit. */
  | { type: "autopilot:pressed"; at: number; runId?: string }
  /**
   * The job-site password, and the candidate's older one (`fallback`): kept in this browser only. `account:set` takes either,
   * keeping the other; an empty `fallback` removes it. `account:secret` answers application pages alone.
   */
  | { type: "account:status" }
  | { type: "account:set"; password?: string; fallback?: string }
  | { type: "account:clear" }
  | { type: "account:secret" }
  /** An account was created on, or signed in to on, the site this tab is showing. `fallback`: signed in with the older password. */
  | { type: "account:known"; fallback?: boolean }
  /** An application form is showing in this tab: whatever sign-in was tried on the way here worked. */
  | { type: "account:through" }
  | { type: "account:forget" }
  | { type: "autopilot:result"; payload: AutopilotResult; runId?: string }
  /** Gmail, read-only, for verification emails. Connect, disconnect and the client ID: from the popup or the app only. */
  | { type: "mail:status" }
  | { type: "mail:connect" }
  | { type: "mail:disconnect" }
  | { type: "mail:clientId"; clientId: string }
  /** Popup only: read the mailbox's recent verification messages and say what would be used. Acts on nothing. */
  | { type: "mail:check" }
  /** An account page waiting for an emailed link or code asks for it. Answered for applicant-system pages only. */
  | { type: "mail:find"; since: number; want?: "link" | "code"; used: string[]; names: string[]; window?: number }
  /**
   * getEmailOtp: the newest code email for this application (owner's older extension's rules, engine/otp.ts).
   * Company names are required; messages before `baselineTimestamp` - 60 s and ids in `ignoreMessageIds` are skipped.
   * `mailbox`: "form" for a code a form emails at Submit (Greenhouse's security code: it goes to the email typed in the
   * form), "account" (the default) for an employer-site account's code (it goes to the employer-account email).
   */
  | { type: "otp:get"; companyHints: string[]; ignoreMessageIds: string[]; baselineTimestamp: number; mailbox?: "form" | "account" }
  /** Reading employers' replies in Gmail (outcomes.ts). Turning it on or off: from the popup or the app only. */
  | { type: "outcomes:status" }
  | { type: "outcomes:set"; on: boolean }
  | { type: "outcomes:scan" };

export interface OutcomeState { on: boolean; lastScan?: number; found: number; lastError?: string; /** "120 of 300" while a long first look is under way, or after one stopped partway. */ progress?: string }

/** What the mailbox had for the page that asked. */
/** What getEmailOtp answers. `off`: Kestrel may not or cannot read the mailbox (the reason says why); polling stops. */
export type OtpResult =
  | { otp: string; messageId: string; seenMessageIds: string[] }
  | { otp: null; reason: string; seenMessageIds: string[]; off?: boolean };

export type MailFind =
  | { status: "found"; v: Verification }
  | { status: "waiting" }
  /** Kestrel may not read mail for this page, or cannot: `reason` is the sentence for the candidate. */
  | { status: "off"; reason: string };

/**
 * The rules for one application. `mode` is already decided for it: in hybrid mode the server sends "auto"
 * when the posting's fit score clears the candidate's line and "review" (with `holdReason`) when it does not.
 */
export interface AutopilotSettings { mode: "review" | "auto" | "hybrid"; dailyCap: number; acceptConsent: boolean; autoDraft: boolean; holdReason?: string; score?: number | null; /** The application agent is on for this run, and available. */ agent?: boolean }
export interface AutopilotJob {
  run: { id: string; url: string; title: string; company: string; jobId: string };
  settings: AutopilotSettings;
  /** The application is showing in the frame on Kestrel's Autopilot page: that frame, not the tab, is the run's page. */
  framed?: boolean;
  /** When the extension handed this run out: a run tried again is a new attempt, though its id is the same. */
  attempt?: number;
}
/**
 * Where a run ended, as a word a program can act on (`reason` is the sentence for the candidate).
 *   before Submit   excluded · no_form · fill_error · blockers · gate · captcha · disabled · no_button · review · stuck · too_many_steps · answer_dropped
 *   after Submit    submitted · captcha_after_submit · code_after_submit · errors_after_submit · no_confirmation
 */
export type AutopilotStop =
  | "no_form" | "fill_error" | "blockers" | "gate" | "captcha" | "disabled" | "no_button" | "review" | "stuck" | "too_many_steps" | "answer_dropped" | "excluded"
  | "submitted" | "captcha_after_submit" | "code_after_submit" | "errors_after_submit" | "no_confirmation";
export interface AutopilotResult {
  state: "submitted" | "ready" | "needs_you" | "failed" | "skipped";
  reason: string;
  url: string;
  stop?: AutopilotStop;
  /** When Submit was pressed (ms since the epoch), if it was: from then on the application may have been sent. */
  pressedAt?: number;
  /** Next / Save and Continue presses before the run ended. */
  steps?: number;
  /** The posting's own Apply control was pressed to bring up the form. */
  opened?: boolean;
  receipt?: { ats: string; stats: unknown; items: Array<{ label: string; status: string; value?: string; source?: string; reason?: string; key?: string; kind?: string; required?: boolean; options?: string[] }> };
  /**
   * When a run did not go through: the form as Kestrel saw it, with nothing the candidate entered (no values,
   * no URL query), so whoever fixes the driver for this site can see what tripped it.
   */
  capture?: FormCapture;
}
export interface FormCapture {
  ats: string;
  url: string;
  title: string;
  step: string | null;
  errors: string;
  buttons: string[];
  fields: Array<{ label: string; kind: string; key: string; required: boolean; status: string; reason?: string; options?: string[]; section?: string }>;
  extension: string;
  /** A run stopped as "stuck": the page when the advance button was pressed and when Kestrel gave up (content/index.ts look()). */
  diag?: { press: Record<string, unknown>; stop: Record<string, unknown>; sameButton: boolean; buttonConnected: boolean; fronted?: boolean };
}
/** The application Autopilot is showing in the frame on Kestrel's Autopilot page (null: the frame is empty). */
export interface AutopilotFrame { runId: string; url: string; title: string; company: string }
export interface AutopilotStatus {
  running: boolean;
  note: string;
  /** Running in that Kestrel tab, in its frame, rather than in tabs of its own. */
  here?: boolean;
  /** The first of `frames`, for a page from before several ran at once. */
  frame?: AutopilotFrame | null;
  /** The applications showing side by side on the Autopilot page, each in a frame named "kestrel-run:<runId>". */
  frames?: AutopilotFrame[];
  /** Applications being filled in tabs of their own (sites that keep the candidate signed in, or a page that will not open in a frame). */
  tabs?: AutopilotFrame[];
  /** In-page mode, and an application is being filled in a background tab of its own. */
  away?: boolean;
}

/**
 * Whether a job-site password is saved in this browser, and an older one beside it (`fallback`; `fallbackSites`: the
 * sites it got through on). Never the passwords themselves.
 */
export interface AccountStatus { saved: boolean; sites: number; fallback: boolean; fallbackSites: number }

export interface Status {
  connected: boolean;
  email?: string;
  apiBase?: string;
}

export interface ResumeFile {
  filename: string;
  mime: string;
  base64: string;
}

export type Response<T> = { ok: true; data: T } | { ok: false; error: string; status?: number };

export interface ResponseMap {
  status: Status;
  connect: Status;
  disconnect: Status;
  bootstrap: Bootstrap;
  resume: ResumeFile | null;
  draft: DraftResponse;
  "agent:step": AgentStepResponse;
  saveAnswers: { saved: number };
  logApplication: { id: string };
  openApp: null;
  "autopilot:start": AutopilotStatus;
  "autopilot:stop": AutopilotStatus;
  "autopilot:show": boolean;
  "autopilot:status": AutopilotStatus;
  "autopilot:hello": AutopilotJob | null;
  wait: null;
  "autopilot:front": boolean;
  "dev:reload": boolean;
  "trace:add": null;
  "dev:trace": { on: boolean; entries: unknown[] };
  "autopilot:pressed": null;
  "account:status": AccountStatus;
  "account:set": AccountStatus;
  "account:clear": AccountStatus;
  /** `fallbackFirst`: the older password is the one that got through on this site before. */
  "account:secret": { password: string; known: boolean; fallback?: string; fallbackFirst: boolean } | null;
  "account:known": null;
  "account:through": null;
  "account:forget": null;
  "autopilot:result": null;
  "mail:status": MailStatus;
  "mail:connect": MailStatus;
  "mail:disconnect": MailStatus;
  "mail:clientId": MailStatus;
  "mail:check": MailCheck;
  "mail:find": MailFind;
  "otp:get": OtpResult;
  "outcomes:status": OutcomeState;
  "outcomes:set": OutcomeState;
  "outcomes:scan": OutcomeState;
}

export function send<R extends Request>(req: R): Promise<Response<ResponseMap[R["type"]]>> {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(req, (res) => {
        const err = chrome.runtime.lastError;
        resolve(err ? { ok: false, error: err.message || "Extension unavailable" } : res);
      });
    } catch (e) {
      // "Extension context invalidated" after an update: the page needs a reload. Say so in words a person can act on.
      const m = e instanceof Error ? e.message : String(e);
      resolve({ ok: false, error: /context invalidated/i.test(m) ? "Kestrel was just updated. Reload this page to use it." : m });
    }
  });
}
