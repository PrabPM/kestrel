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
  | { type: "autopilot:result"; payload: AutopilotResult };

export interface AutopilotSettings { mode: "review" | "auto"; dailyCap: number; acceptConsent: boolean; autoDraft: boolean }
export interface AutopilotJob { run: { id: string; url: string; title: string; company: string; jobId: string }; settings: AutopilotSettings }
export interface AutopilotResult {
  state: "submitted" | "ready" | "needs_you" | "failed" | "skipped";
  reason: string;
  url: string;
  receipt?: { ats: string; stats: unknown; items: Array<{ label: string; status: string; value?: string; source?: string; reason?: string }> };
}
export interface AutopilotStatus { running: boolean; note: string }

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
