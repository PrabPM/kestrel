import { and, desc, eq, inArray } from "drizzle-orm";
import { getDb, schema } from "./db";
import { boardFromUrl } from "./jobs/boards";

/**
 * How well Autopilot does, site by site: the share of runs that went through, why the others stopped, which
 * fields the drivers could not write, and for each run that did not go through a capture of the form to fix
 * the driver from. The capture holds the form's structure only (labels, kinds, options, statuses, the
 * form's own errors), never what the candidate entered.
 */

export type Outcome = "success" | "question" | "access" | "failure" | "skipped" | "pending";

/** Where a run ended, in the four buckets that matter for fixing things. */
export function outcomeOf(state: string, stop: string): Outcome {
  if (state === "queued" || state === "running") return "pending";
  if (state === "skipped") return "skipped";
  if (state === "submitted" || state === "ready") return "success";
  // A required question nobody could ground: the record (or the agent) has a gap.
  if (stop === "blockers") return "question";
  // The site's own walls: a sign-in, a CAPTCHA, an emailed code. Kestrel stops on purpose.
  if (["gate", "captcha", "code_after_submit", "captcha_after_submit", "excluded"].includes(stop)) return "access";
  if (!stop) return state === "needs_you" ? "question" : "failure";
  return "failure";
}

export const STOP_LABEL: Record<string, string> = {
  submitted: "Submitted", review: "Filled, held for review", no_button: "Filled, no Submit found",
  blockers: "A required question needed the candidate", gate: "Sign-in or account wall", captcha: "CAPTCHA",
  code_after_submit: "Emailed code after Submit", captcha_after_submit: "CAPTCHA after Submit", excluded: "Excluded employer",
  no_form: "No form found", fill_error: "The form could not be filled", stuck: "Could not move to the next step",
  disabled: "Submit stayed disabled", too_many_steps: "Too many steps", answer_dropped: "An answer did not stick",
  errors_after_submit: "Form errors after Submit", no_confirmation: "No confirmation after Submit",
};

/** The applicant system a URL belongs to, or its host. */
export function atsOf(url: string): string {
  const b = boardFromUrl(url);
  if (b) return b.source;
  try { return new URL(url).hostname.replace(/^www\./, ""); } catch { return "unknown"; }
}

/** Only the structure of the form survives; anything that could be the candidate's is dropped. */
export function sanitizeCapture(raw: unknown): Record<string, unknown> | null {
  if (!raw || typeof raw !== "object") return null;
  const c = raw as Record<string, unknown>;
  const str = (v: unknown, n: number) => (typeof v === "string" ? v.slice(0, n) : "");
  let url = str(c.url, 500);
  try { const u = new URL(url); url = `${u.origin}${u.pathname}`; } catch { url = ""; }
  const fields = Array.isArray(c.fields) ? c.fields.slice(0, 200).map((f) => {
    const x = (f ?? {}) as Record<string, unknown>;
    return { label: str(x.label, 200), kind: str(x.kind, 30), key: str(x.key, 40), required: !!x.required, status: str(x.status, 20), reason: str(x.reason, 200) || undefined, options: Array.isArray(x.options) ? x.options.slice(0, 30).map((o) => str(o, 120)) : undefined, section: str(x.section, 80) || undefined };
  }) : [];
  return { ats: str(c.ats, 40), url, title: str(c.title, 200), step: str(c.step, 120) || null, errors: str(c.errors, 400), buttons: Array.isArray(c.buttons) ? c.buttons.slice(0, 25).map((b) => str(b, 60)) : [], fields, extension: str(c.extension, 20), diag: sanitizeDiag(c.diag) };
}

/** A stuck run's look at the page (extension: content/index.ts look()): numbers, flags and short page labels, nothing else. */
function sanitizeDiag(raw: unknown): Record<string, unknown> | undefined {
  if (!raw || typeof raw !== "object") return undefined;
  const flat = (v: unknown) => {
    if (!v || typeof v !== "object") return undefined;
    const out: Record<string, string | number | boolean | null> = {};
    for (const [k, x] of Object.entries(v as Record<string, unknown>).slice(0, 24)) {
      if (typeof x === "number" || typeof x === "boolean" || x === null) out[k.slice(0, 30)] = x;
      else if (typeof x === "string") out[k.slice(0, 30)] = x.slice(0, 120);
    }
    return out;
  };
  const d = raw as Record<string, unknown>;
  return { press: flat(d.press), stop: flat(d.stop), sameButton: !!d.sameButton, buttonConnected: !!d.buttonConnected, fronted: !!d.fronted };
}

export interface SiteStats { ats: string; runs: number; success: number; question: number; access: number; failure: number; skipped: number; rate: number | null; automation: number | null; stops: Array<[string, number]> }
export interface FieldIssue { ats: string; label: string; kind: string; status: string; count: number; reason: string }
export interface Reliability {
  sites: SiteStats[];
  total: SiteStats;
  /** Fields a driver could not write (status failed), and required questions left open, most frequent first. */
  fields: FieldIssue[];
  /** The latest runs that did not go through, with a capture to fix from. */
  recent: Array<{ id: string; ats: string; title: string; company: string; state: string; stop: string; reason: string; at: Date; hasCapture: boolean }>;
}

interface RunRow { id: string; ats: string; stop: string; state: string; title: string; company: string; reason: string; url: string; receipt: unknown; capture: unknown; updatedAt: Date; jobId: string }

export function summarize(runs: RunRow[]): Reliability {
  const by = new Map<string, RunRow[]>();
  for (const r of runs) {
    if (r.jobId.startsWith("practice:")) continue;
    const ats = r.ats || atsOf(r.url);
    by.set(ats, [...(by.get(ats) ?? []), r]);
  }
  const stat = (ats: string, rs: RunRow[]): SiteStats => {
    const n = { success: 0, question: 0, access: 0, failure: 0, skipped: 0 };
    const stops = new Map<string, number>();
    let runsDone = 0;
    for (const r of rs) {
      const o = outcomeOf(r.state, r.stop);
      if (o === "pending") continue;
      runsDone++;
      n[o]++;
      if (o !== "success" && o !== "skipped") stops.set(r.stop || r.state, (stops.get(r.stop || r.state) ?? 0) + 1);
    }
    const tried = runsDone - n.skipped;
    return { ats, runs: runsDone, ...n, rate: tried ? n.success / tried : null, automation: n.success + n.failure ? n.success / (n.success + n.failure) : null, stops: [...stops].sort((a, b) => b[1] - a[1]) };
  };
  const sites = [...by].map(([ats, rs]) => stat(ats, rs)).filter((s) => s.runs).sort((a, b) => b.runs - a.runs);
  const total = stat("all", [...by.values()].flat());

  const issues = new Map<string, FieldIssue>();
  for (const r of runs) {
    if (r.jobId.startsWith("practice:")) continue;
    const items = ((r.receipt as { items?: Array<{ label: string; status: string; kind?: string; required?: boolean; reason?: string }> } | null)?.items) ?? [];
    for (const i of items) {
      const open = i.status === "failed" || (i.required && (i.status === "unanswered" || i.status === "needs_you" || i.status === "suggested"));
      if (!open) continue;
      const ats = r.ats || atsOf(r.url);
      const k = `${ats}|${i.status === "failed" ? "failed" : "open"}|${i.label.toLowerCase().replace(/\s+/g, " ").slice(0, 120)}`;
      const cur = issues.get(k) ?? { ats, label: i.label.slice(0, 160), kind: i.kind ?? "", status: i.status === "failed" ? "failed" : "left open", count: 0, reason: i.reason ?? "" };
      cur.count++;
      issues.set(k, cur);
    }
  }
  const fields = [...issues.values()].sort((a, b) => b.count - a.count || (a.status === "failed" ? -1 : 1)).slice(0, 40);
  const recent = runs.filter((r) => !r.jobId.startsWith("practice:") && ["failure", "question", "access"].includes(outcomeOf(r.state, r.stop)))
    .sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime()).slice(0, 30)
    .map((r) => ({ id: r.id, ats: r.ats || atsOf(r.url), title: r.title, company: r.company, state: r.state, stop: r.stop, reason: r.reason, at: r.updatedAt, hasCapture: !!r.capture }));
  return { sites, total, fields, recent };
}

/** For one account, or for every account (the operator's view). */
export async function reliability(userIds?: string[]): Promise<Reliability> {
  const db = await getDb();
  const R = schema.autopilotRuns;
  const cols = { id: R.id, ats: R.ats, stop: R.stop, state: R.state, title: R.title, company: R.company, reason: R.reason, url: R.url, receipt: R.receipt, capture: R.capture, updatedAt: R.updatedAt, jobId: R.jobId };
  const rows = await db.select(cols).from(R).where(userIds ? inArray(R.userId, userIds) : undefined).orderBy(desc(R.updatedAt)).limit(5000);
  return summarize(rows);
}

export async function captureOf(runId: string, userId: string | null): Promise<{ run: { title: string; company: string; state: string; stop: string; reason: string }; capture: unknown } | null> {
  const db = await getDb();
  const R = schema.autopilotRuns;
  const [r] = await db.select().from(R).where(userId ? and(eq(R.id, runId), eq(R.userId, userId)) : eq(R.id, runId)).limit(1);
  return r ? { run: { title: r.title, company: r.company, state: r.state, stop: r.stop, reason: r.reason }, capture: r.capture } : null;
}
