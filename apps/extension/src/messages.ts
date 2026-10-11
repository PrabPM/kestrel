import type { Bootstrap, DraftRequest, DraftResponse, LogApplicationRequest, SaveAnswersRequest } from "@kestrel/shared";

/** Messages handled by the service worker. Content scripts never talk to the API directly. */
export type Request =
  | { type: "status" }
  | { type: "connect"; token: string; apiBase: string }
  | { type: "disconnect" }
  | { type: "bootstrap"; force?: boolean }
  | { type: "resume" }
  | { type: "draft"; payload: DraftRequest }
  | { type: "saveAnswers"; payload: SaveAnswersRequest }
  | { type: "logApplication"; payload: LogApplicationRequest }
  | { type: "openApp"; path?: string }
  | { type: "autopilot:start" }
  | { type: "autopilot:stop" }
  | { type: "autopilot:status" }
  /** A tab asks whether Autopilot opened it, and if so what to do. */
  | { type: "autopilot:hello" }
  /** The tab is about to press Submit. */
  | { type: "autopilot:pressed"; at: number }
  /** The job-site password: kept in this browser only. `account:secret` answers application pages alone. */
  | { type: "account:status" }
  | { type: "account:set"; password: string }
  | { type: "account:clear" }
  | { type: "account:secret" }
  /** An account was created on, or signed in to on, the site this tab is showing. */
  | { type: "account:known" }
  /** An application form is showing in this tab: whatever sign-in was tried on the way here worked. */
  | { type: "account:through" }
  | { type: "autopilot:result"; payload: AutopilotResult };

export interface AutopilotSettings { mode: "review" | "auto"; dailyCap: number; acceptConsent: boolean; autoDraft: boolean }
export interface AutopilotJob { run: { id: string; url: string; title: string; company: string; jobId: string }; settings: AutopilotSettings }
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
}
export interface AutopilotStatus { running: boolean; note: string }

/** Whether a job-site password is saved in this browser. Never the password itself. */
export interface AccountStatus { saved: boolean; sites: number }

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
  saveAnswers: { saved: number };
  logApplication: { id: string };
  openApp: null;
  "autopilot:start": AutopilotStatus;
  "autopilot:stop": AutopilotStatus;
  "autopilot:status": AutopilotStatus;
  "autopilot:hello": AutopilotJob | null;
  "autopilot:pressed": null;
  "account:status": AccountStatus;
  "account:set": AccountStatus;
  "account:clear": AccountStatus;
  "account:secret": { password: string; known: boolean } | null;
  "account:known": null;
  "account:through": null;
  "autopilot:result": null;
}

export function send<R extends Request>(req: R): Promise<Response<ResponseMap[R["type"]]>> {
  return new Promise((resolve) => {
    try {
      chrome.runtime.sendMessage(req, (res) => {
        const err = chrome.runtime.lastError;
        resolve(err ? { ok: false, error: err.message || "Extension unavailable" } : res);
      });
    } catch (e) {
      // "Extension context invalidated" after an update: the page needs a reload.
      resolve({ ok: false, error: e instanceof Error ? e.message : String(e) });
    }
  });
}
