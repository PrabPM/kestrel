import { vi } from "vitest";
import type { AgentStepRequest, AgentStepResponse, DraftRequest, SaveAnswersRequest, SavedAnswer } from "@kestrel/shared";
import { setWait } from "../src/engine/dom";
import type { AutopilotJob, AutopilotResult } from "../src/messages";
import { answers, profile } from "./profile";

/**
 * Runs the real content script (src/content/index.ts) as Autopilot's tab, in vitest's jsdom environment: the service
 * worker is a stub that hands over one run and records what the page tells it. One run per test file (the script
 * installs itself on the page once). Time is virtual: every wait the script makes moves the clock on by its length,
 * so a 30-second wait for a confirmation takes milliseconds.
 */
export interface Started {
  /** What the page reported when the run ended. */
  result: Promise<AutopilotResult>;
  /** Every message the page sent, by type. */
  sent: string[];
  results: AutopilotResult[];
  /** Every agent step the page asked for, in order (with agent on). */
  agentCalls: AgentStepRequest[];
  /** Every saveAnswers the page sent, with when (the agent call count at that moment). */
  saved: Array<{ payload: SaveAnswersRequest; afterAgentCalls: number; at: string }>;
  /** Every draft request (the backup drafter), answered with no drafts. */
  drafts: DraftRequest[];
}

/** The server's side of the agent, scripted: given the request (and how many came before), what it answers. */
export type AgentScript = (req: AgentStepRequest, n: number) => AgentStepResponse | { error: string };

export async function startRun(opts: {
  url: string; html: string; title?: string; mode?: "auto" | "review"; session?: Record<string, string>;
  /** Called once the page is in place and before the script is loaded: the test's stand-in for the site's own script. */
  site?: (doc: Document) => void;
  /** Autopilot's settings for the run, over the defaults (auto, consent accepted, no drafting, no agent). */
  settings?: Partial<AutopilotJob["settings"]>;
  /** With agent on: what the server answers each agent:step. */
  agent?: AgentScript;
  /** The candidate's saved answers, over the test profile's. */
  answers?: SavedAnswer[];
}): Promise<Started> {
  (globalThis as unknown as { jsdom: { reconfigure(o: { url: string }): void } }).jsdom.reconfigure({ url: opts.url });
  // jsdom has no innerText (no layout): the text, as a browser gives it for what is shown.
  if (!("innerText" in HTMLElement.prototype)) Object.defineProperty(HTMLElement.prototype, "innerText", { configurable: true, get() { return (this as HTMLElement).textContent ?? ""; } });
  // In vitest's jsdom the page's window is the test's global, which jsdom's event constructors do not take for a `view`.
  const g = globalThis as unknown as Record<string, new (t: string, i?: Record<string, unknown>) => Event>;
  for (const name of ["UIEvent", "MouseEvent", "PointerEvent", "KeyboardEvent", "FocusEvent", "InputEvent"]) {
    const Native = g[name];
    if (Native) g[name] = class extends Native { constructor(t: string, i: Record<string, unknown> = {}) { const { view: _view, ...rest } = i; super(t, rest); } };
  }
  document.documentElement.innerHTML = opts.html;
  if (opts.title) document.title = opts.title;
  for (const [k, v] of Object.entries(opts.session ?? {})) sessionStorage.setItem(k, v);
  opts.site?.(document);

  const job: AutopilotJob = {
    run: { id: "run-1", url: opts.url, title: "Senior Product Manager", company: "Acme", jobId: "job-1" },
    settings: { mode: opts.mode ?? "auto", dailyCap: 50, acceptConsent: true, autoDraft: false, agent: !!opts.agent, ...opts.settings },
  };
  const sent: string[] = [];
  const results: AutopilotResult[] = [];
  const agentCalls: AgentStepRequest[] = [];
  const saved: Started["saved"] = [];
  const drafts: DraftRequest[] = [];
  let ended: (r: AutopilotResult) => void = () => {};
  const result = new Promise<AutopilotResult>((r) => { ended = r; });
  const answer = (req: { type: string; payload?: unknown }): unknown => {
    sent.push(req.type);
    switch (req.type) {
      case "agent:step": {
        const body = JSON.parse(JSON.stringify(req.payload)) as AgentStepRequest;
        agentCalls.push(body);
        const out = opts.agent ? opts.agent(body, agentCalls.length) : { session: "s", actions: [], done: true };
        return "error" in out ? { ok: false, error: out.error } : { ok: true, data: out };
      }
      case "draft": drafts.push(req.payload as DraftRequest); return { ok: true, data: { drafts: [], draftsLeft: null } };
      case "saveAnswers": saved.push({ payload: req.payload as SaveAnswersRequest, afterAgentCalls: agentCalls.length, at: document.location.href }); return { ok: true, data: { saved: 1 } };
      case "status": return { ok: true, data: { connected: true } };
      case "bootstrap": return { ok: true, data: { user: { email: "maya@example.com", name: "Maya", plan: "free" }, profile, answers: opts.answers ?? answers, resume: null, ai: { enabled: false, draftsLeft: 0 } } };
      case "autopilot:hello": return { ok: true, data: job };
      case "autopilot:result": results.push(req.payload as AutopilotResult); ended(req.payload as AutopilotResult); return { ok: true, data: null };
      default: return { ok: true, data: null };
    }
  };
  (globalThis as unknown as { chrome: unknown }).chrome = {
    runtime: {
      lastError: undefined,
      getManifest: () => ({ version: "0.0.0-test" }),
      onMessage: { addListener: () => {} },
      sendMessage: (req: { type: string }, cb?: (res: unknown) => void) => { const res = answer(req); setTimeout(() => cb?.(res), 0); },
    },
    storage: { local: { get: async () => ({}), remove: async () => {} } },
  };

  let offset = 0;
  const real = Date.now.bind(Date);
  vi.spyOn(Date, "now").mockImplementation(() => real() + offset);
  await import("../src/content/index");
  setWait((ms) => new Promise<void>((r) => { offset += ms; setTimeout(r, 1); }));
  return { result, sent, results, agentCalls, saved, drafts };
}

/** Gives an element the box a browser would lay out (jsdom lays nothing out). */
export function boxed<T extends Element>(el: T, width: number, height: number): T {
  el.getBoundingClientRect = () => ({ width, height, top: 0, left: 0, right: width, bottom: height, x: 0, y: 0, toJSON: () => ({}) }) as DOMRect;
  el.getClientRects = () => [el.getBoundingClientRect()] as unknown as DOMRectList;
  return el;
}

/** Waits (in real time) until `fn` holds. */
export async function until(fn: () => boolean, ms = 10_000): Promise<boolean> {
  const end = performance.now() + ms;
  while (performance.now() < end) { if (fn()) return true; await new Promise((r) => setTimeout(r, 10)); }
  return fn();
}
