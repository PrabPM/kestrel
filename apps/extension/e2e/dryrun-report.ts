import { writeFileSync } from "node:fs";
import { join } from "node:path";
import type { FillStats } from "@kestrel/shared";
import type { AutopilotResult } from "../src/messages";

/** What a dry run records about each posting, how a run is judged, and the report written from them. See dryrun.ts. */

export interface Blocked {
  t: number;
  /** write: a request that would have changed something, aborted · read_with_answers: a GET carrying what was typed, aborted
   *  stubbed: answered locally · socket: a message to a web socket, dropped */
  kind: "write" | "read_with_answers" | "stubbed" | "socket" | "handoff";
  method: string;
  host: string;
  path: string;
  type: string;
  bytes?: number;
  /** The request's body held the candidate's email, phone or name. */
  carries?: boolean;
  multipart?: boolean;
  /** A form post that replaces the page. */
  nav?: boolean;
  /** The operation's name, where the site names its requests (GraphQL). */
  op?: string;
}

export interface Discovery {
  at: string;
  sources: Record<string, { boards: number; ok: number; postings: number; failed: Array<{ board: string; error: string }> }>;
}

export interface Run {
  id: string;
  job: { id: string; source: string; board: string; company: string; title: string; family: string; location: string; url: string; applyUrl: string };
  fit?: number;
  worker: number;
  startedAt: number;
  endedAt?: number;
  /** What Autopilot reported; null when it never did. */
  result?: AutopilotResult | null;
  blocked: Blocked[];
  drafts?: number;
  page?: { url: string; title: string; hidden: boolean; invalid: string[]; errors: string[]; text: string; controls: number; getSubmit: string | null } | null;
  harness?: string;
  verdict: string;
  detail: string;
}

/**
 * How each run ended, in the order the journey can break.
 * `sent` is the whole journey: discovered, opened, filled, Submit pressed, and the application on its way out when the dry run stopped it.
 */
export const VERDICTS: Record<string, { label: string; stage: number; note: string }> = {
  sent: { label: "Sent (stopped at the browser)", stage: 6, note: "Submit was pressed and the request carrying the application was aborted on its way out. On a real run this is an application." },
  sent_after_check: { label: "Submit pressed, bot check first", stage: 5, note: "Submit was pressed, the form accepted every answer and called its invisible bot check (reCAPTCHA, hCaptcha, Turnstile) before sending. The dry run blocks that call, so the send itself was never reached." },
  sent_started: { label: "Submit pressed, send began", stage: 5, note: "Submit was pressed and the form wrote to its own site, but the request stopped was not the application itself (an upload ticket, a token)." },
  rejected: { label: "Submit pressed, form refused", stage: 4, note: "Submit was pressed and the form's own validation refused it: something Kestrel reported as filled, or did not see, was missing. An engine fault." },
  pressed_silent: { label: "Submit pressed, no reaction", stage: 4, note: "Submit was pressed and the page neither tried to send nor complained. Usually the wrong button." },
  false_confirmation: { label: "False confirmation", stage: 4, note: "Autopilot reported a confirmation page although nothing was sent. An engine fault, and the worst kind: the tracker would say applied." },
  needs_candidate: { label: "Stopped: required questions", stage: 3, note: "Filled, but a required question was left for the candidate (one Kestrel never answers, or one it had no answer for)." },
  answer_dropped: { label: "Stopped: form dropped an answer", stage: 3, note: "The form cleared a required answer after it was entered." },
  captcha: { label: "Stopped: CAPTCHA on the form", stage: 3, note: "A challenge the candidate has to solve was on screen before Submit. Never attempted." },
  submit_disabled: { label: "Stopped: Submit switched off", stage: 3, note: "The form kept its Submit button disabled: it considers something missing that Kestrel reported complete." },
  no_submit: { label: "Filled, no Submit found", stage: 3, note: "Everything required was filled but no Submit or Next control was recognised." },
  multi_step: { label: "Stopped at a step's save", stage: 3, note: "A form with several steps: the first was filled and Next pressed, and the step's save was blocked by the dry run. As far as a dry run can go." },
  review: { label: "Filled, left for review", stage: 3, note: "Review mode: filled and waiting at Submit." },
  gate: { label: "Sign-in or consent first", stage: 2, note: "The posting opened on a sign-in, an email check, a consent notice or a bot check. Recognised and left alone." },
  starts_with_write: { label: "Opens only by writing", stage: 2, note: "No sign-in is asked for, but the page asks its server to open a draft application before it shows any field (Workday employers that take applications without an account). The dry run stops that request, so the form never appears. On a real run these go straight to the form." },
  fill_error: { label: "Could not fill", stage: 2, note: "The form was found and the fill failed outright." },
  no_form: { label: "No form found", stage: 1, note: "The posting opened but no application form was recognised on it." },
  timeout: { label: "Never reported", stage: 1, note: "The tab never reported back: the page did not load, or the extension does not run on the address the posting led to." },
};

const BOT = /(^|\.)(recaptcha\.net|hcaptcha\.com|challenges\.cloudflare\.com|captcha-delivery\.com|arkoselabs\.com|funcaptcha\.com|perimeterx\.net|px-cloud\.net|datadome\.co|geetest\.com|recruiteecdn\.com)$/;
const isBot = (b: Blocked) => BOT.test(b.host) || (/(^|\.)google\.com$|(^|\.)gstatic\.com$/.test(b.host) && /recaptcha/.test(b.path));
const site = (h: string) => h.split(".").slice(-2).join(".");
const host = (u: string) => { try { return new URL(u).hostname; } catch { return ""; } };
const short = (b: Blocked) => `${b.method} ${b.host}${b.path}${b.op ? ` ${b.op}` : ""}${b.bytes ? ` (${b.bytes} bytes)` : ""}`;

export function verdictOf(run: Run): { verdict: string; detail: string } {
  const r = run.result;
  const writes = run.blocked.filter((b) => b.kind === "write");
  const form = site(host(run.page?.url || r?.url || run.job.applyUrl));
  const own = (b: Blocked) => site(b.host) === form;
  const pressed = r?.pressedAt;
  if (r?.state === "submitted") return { verdict: "false_confirmation", detail: `Reported submitted on a page that says: ${run.page?.text.slice(0, 140) ?? "(page gone)"}` };
  if (pressed) {
    const after = writes.filter((b) => b.t >= pressed - 200 && !isBot(b));
    const carrying = after.find((b) => b.carries || (b.multipart && own(b)) || b.nav);
    if (carrying) return { verdict: "sent", detail: short(carrying) };
    if (run.page?.invalid.length) return { verdict: "rejected", detail: `Invalid: ${run.page.invalid.join(", ")}${run.page.errors.length ? ` · ${run.page.errors.slice(0, 3).join(" | ")}` : ""}` };
    const bot = writes.find((b) => b.t >= pressed - 200 && isBot(b));
    if (bot) return { verdict: "sent_after_check", detail: `${bot.host}${bot.path}` };
    const mine = after.find(own);
    if (mine) return { verdict: "sent_started", detail: short(mine) };
    if (r?.stop === "errors_after_submit" || run.page?.errors.length) return { verdict: "rejected", detail: (r?.reason || "").replace(/^The form reported: /, "") || run.page!.errors.slice(0, 3).join(" | ") };
    return { verdict: "pressed_silent", detail: r?.reason ?? "" };
  }
  if (!r) return { verdict: "timeout", detail: run.harness ?? "" };
  const items = r.receipt?.items ?? [];
  switch (r.stop) {
    case "blockers": {
      const need = items.filter((i) => i.required && i.status !== "filled" && i.status !== "kept");
      return { verdict: "needs_candidate", detail: need.map((i) => `${i.label.slice(0, 60)}${i.status === "failed" ? " [failed]" : i.key && i.key !== "custom" ? ` [${i.key}]` : ""}`).join(" · ") || r.reason };
    }
    case "gate": return { verdict: "gate", detail: r.reason.split(".")[0] };
    case "captcha": return { verdict: "captcha", detail: "" };
    case "disabled": return { verdict: "submit_disabled", detail: "" };
    case "no_button": return { verdict: "no_submit", detail: "" };
    case "review": return { verdict: "review", detail: "" };
    // Next was pressed. A save that carried the step's answers and was stopped is the dry run's own limit;
    // a step that never tried to save turned the answers down.
    case "stuck": return { verdict: writes.some((b) => !isBot(b) && (b.carries || (b.multipart && own(b)) || b.nav)) ? "multi_step" : "rejected", detail: `step ${(r.steps ?? 0) + 1} · ${r.reason.replace(/^The form reported: /, "")}` };
    case "too_many_steps": return { verdict: "multi_step", detail: r.reason };
    case "answer_dropped": return { verdict: "answer_dropped", detail: r.reason };
    case "fill_error": return { verdict: "fill_error", detail: r.reason };
    case "no_form": {
      // The page asked its own server to start the application and was stopped: that, not a missing form, is why nothing showed.
      const start = writes.find((b) => own(b) && /\/jobapplications?\b|\/apply\b|\/applications?\b|startapplication/i.test(b.path) && !/log|metric|telemetry|rum\b|analytics/i.test(b.path));
      if (start) return { verdict: "starts_with_write", detail: short(start) };
      return { verdict: "no_form", detail: `${run.page?.title ?? ""} · ${run.page?.text.slice(0, 100) ?? ""}` };
    }
  }
  if (/timed out/i.test(r.reason)) return { verdict: "timeout", detail: r.reason };
  if (/tab was closed/i.test(r.reason)) {
    // A plain form post replaced the page before Autopilot could say it had pressed Submit.
    const nav = writes.find((b) => b.nav);
    return nav ? { verdict: "sent", detail: short(nav) } : { verdict: "timeout", detail: r.reason };
  }
  return { verdict: r.state === "failed" ? "fill_error" : "needs_candidate", detail: r.reason };
}

const pct = (n: number, d: number) => (d ? `${Math.round((100 * n) / d)}%` : "–");
const table = (head: string[], rows: Array<Array<string | number>>) => [`| ${head.join(" | ")} |`, `|${head.map((_, i) => (i ? "--:" : "---")).join("|")}|`, ...rows.map((r) => `| ${r.join(" | ")} |`)].join("\n");
const clean = (s: string) => s.replace(/\|/g, "/").replace(/\s+/g, " ").trim();
/** One question asked many ways: the employer's name, numbers and punctuation are not what tells two questions apart. */
const norm = (label: string, company: string) => {
  let s = label.toLowerCase();
  for (const part of company.toLowerCase().split(/[\s,.()]+/).filter((p) => p.length > 3)) s = s.split(part).join("{employer}");
  return s.replace(/[*:?!.]+\s*$/g, "").replace(/\(.*?\)/g, " ").replace(/\d+/g, "#").replace(/[^a-z#{} ]+/g, " ").replace(/\s+/g, " ").trim().slice(0, 90);
};

export function report(dir: string, runs: Run[], discovery: Discovery): string {
  const sources = [...new Set(runs.map((r) => r.job.source))];
  const stage = (r: Run) => VERDICTS[r.verdict]?.stage ?? 0;
  const stats = (r: Run) => r.result?.receipt?.stats as FillStats | undefined;
  const employers = new Set(runs.map((r) => `${r.job.source}:${r.job.board}`));
  const row = (name: string, rs: Run[]) => {
    const d = discovery.sources[name];
    const reached = rs.filter((r) => stage(r) >= 2 && r.verdict !== "gate" && r.verdict !== "fill_error" && r.verdict !== "starts_with_write");
    const total = rs.reduce((n, r) => n + (stats(r)?.total ?? 0), 0);
    const filled = rs.reduce((n, r) => n + (stats(r)?.filled ?? 0) + (stats(r)?.kept ?? 0), 0);
    const failed = rs.reduce((n, r) => n + (stats(r)?.failed ?? 0), 0);
    return [
      name, d ? `${d.ok}/${d.boards}` : "–", d ? d.postings : "–", rs.length, `${reached.length} (${pct(reached.length, rs.length)})`,
      total ? `${pct(filled, total)} of ${total}` : "–", failed,
      `${rs.filter((r) => stage(r) >= 4).length} (${pct(rs.filter((r) => stage(r) >= 4).length, rs.length)})`,
      `${rs.filter((r) => stage(r) >= 5).length} (${pct(rs.filter((r) => stage(r) >= 5).length, rs.length)})`,
      rs.filter((r) => r.verdict === "sent").length,
    ];
  };
  const out: string[] = [];
  const pressed = runs.filter((r) => stage(r) >= 4);
  const through = runs.filter((r) => stage(r) >= 5);
  out.push(`# Dry run: discovery to Submit, nothing sent`, "");
  out.push(`Run \`${dir.split("/").pop()}\`, discovery at ${discovery.at}. ${runs.length} postings on ${sources.length} applicant systems, ${employers.size} employers. Fictional candidate, every write request aborted in the browser.`, "");
  out.push(`- **${through.length} of ${runs.length} (${pct(through.length, runs.length)})** went the whole way unattended: found on the employer's board, opened, filled, Submit pressed, and the form began to send.`);
  out.push(`- ${pressed.length - through.length} more had Submit pressed and the form refused or did not react. Those are engine faults.`);
  out.push(`- ${runs.filter((r) => stage(r) === 3).length} were filled and stopped before Submit: ${runs.filter((r) => r.verdict === "needs_candidate").length} on a required question left for the candidate, ${runs.filter((r) => r.verdict === "multi_step").length} at a step the dry run cannot save, ${runs.filter((r) => stage(r) === 3 && r.verdict !== "needs_candidate" && r.verdict !== "multi_step").length} for another reason.`);
  out.push(`- ${runs.filter((r) => stage(r) <= 2).length} never got to a filled form: ${runs.filter((r) => r.verdict === "gate").length} met a sign-in, an email check or a bot check (recognised, and left alone), ${runs.filter((r) => r.verdict === "starts_with_write").length} open only by writing to the employer's system, ${runs.filter((r) => r.verdict === "no_form").length} showed no form that was recognised, ${runs.filter((r) => r.verdict === "timeout").length} never reported.`, "");

  out.push(`## By system`, "", table(["System", "Boards read", "Postings found", "Tried", "Form reached", "Fields filled", "Fields failed", "Submit pressed", "Send began", "Application stopped at the edge"], [...sources.map((s) => row(s, runs.filter((r) => r.job.source === s))), row("**all**", runs).map((c, i) => (i === 1 || i === 2 ? "" : c))]), "");

  out.push(`## How runs ended`, "");
  const counts = new Map<string, Run[]>();
  for (const r of runs) counts.set(r.verdict, [...(counts.get(r.verdict) ?? []), r]);
  out.push(table(["Outcome", "Runs", "Share", "Systems"], [...counts.entries()].sort((a, b) => (VERDICTS[b[0]]?.stage ?? 0) - (VERDICTS[a[0]]?.stage ?? 0) || b[1].length - a[1].length).map(([v, rs]) => {
    const by = new Map<string, number>();
    for (const r of rs) by.set(r.job.source, (by.get(r.job.source) ?? 0) + 1);
    return [VERDICTS[v]?.label ?? v, rs.length, pct(rs.length, runs.length), [...by.entries()].sort((a, b) => b[1] - a[1]).map(([s, n]) => `${s} ${n}`).join(", ")];
  })), "");
  for (const v of [...counts.keys()].sort((a, b) => (VERDICTS[b]?.stage ?? 0) - (VERDICTS[a]?.stage ?? 0))) if (VERDICTS[v]) out.push(`- **${VERDICTS[v].label}.** ${VERDICTS[v].note}`);
  out.push("");

  // What a candidate would have been asked, most common first: the list that says what to teach Kestrel next.
  const asked = new Map<string, { label: string; n: number; alone: number; keys: Set<string>; kinds: Set<string>; sources: Set<string>; statuses: Map<string, number> }>();
  for (const r of runs.filter((x) => x.verdict === "needs_candidate")) {
    const need = (r.result?.receipt?.items ?? []).filter((i) => i.required && i.status !== "filled" && i.status !== "kept");
    for (const i of need) {
      const k = i.key && i.key !== "custom" ? `[${i.key}]` : norm(i.label, r.job.company);
      const e = asked.get(k) ?? { label: i.label, n: 0, alone: 0, keys: new Set(), kinds: new Set(), sources: new Set(), statuses: new Map() };
      e.n++;
      if (need.length === 1) e.alone++;
      e.keys.add(i.key ?? "");
      e.kinds.add(i.kind ?? "");
      e.sources.add(r.job.source);
      e.statuses.set(i.status, (e.statuses.get(i.status) ?? 0) + 1);
      asked.set(k, e);
    }
  }
  if (asked.size) {
    out.push(`## Required questions left for the candidate`, "", `Across the ${counts.get("needs_candidate")?.length ?? 0} runs that stopped on one. "Only blocker" counts the runs where this was the single thing in the way.`, "");
    out.push(table(["Question", "Runs", "Only blocker", "Kind", "Why", "Systems"], [...asked.entries()].sort((a, b) => b[1].n - a[1].n).slice(0, 60).map(([k, e]) => [
      clean(k.startsWith("[") ? `${k} e.g. "${e.label.slice(0, 70)}"` : e.label.slice(0, 110)), e.n, e.alone, [...e.kinds].filter(Boolean).join(", "),
      [...e.statuses.entries()].map(([s, n]) => `${s} ${n}`).join(", "), [...e.sources].join(", "),
    ])), "");
  }

  const failures = runs.flatMap((r) => (r.result?.receipt?.items ?? []).filter((i) => i.status === "failed").map((i) => ({ r, i })));
  if (failures.length) {
    out.push(`## Fields the engine tried and failed to fill`, "", `${failures.length} fields on ${new Set(failures.map((f) => f.r.id)).size} forms.`, "");
    const by = new Map<string, { n: number; eg: (typeof failures)[number]; sources: Set<string> }>();
    for (const f of failures) {
      const k = `${f.r.job.source}|${f.i.key && f.i.key !== "custom" ? f.i.key : norm(f.i.label, f.r.job.company)}|${(f.i.reason ?? "").slice(0, 50)}`;
      const e = by.get(k) ?? { n: 0, eg: f, sources: new Set() };
      e.n++;
      e.sources.add(f.r.job.source);
      by.set(k, e);
    }
    out.push(table(["System", "Field", "Kind", "Times", "What the engine said", "Example run"], [...by.values()].sort((a, b) => b.n - a.n).slice(0, 60).map((e) => [e.eg.r.job.source, clean(e.eg.i.label.slice(0, 70)), `${e.eg.i.kind ?? ""}${e.eg.i.key && e.eg.i.key !== "custom" ? ` [${e.eg.i.key}]` : ""}`, e.n, clean((e.eg.i.reason ?? "").slice(0, 110)), e.eg.r.id])), "");
  }

  const list = (title: string, intro: string, rs: Run[]) => {
    if (!rs.length) return;
    out.push(`## ${title}`, "", intro, "", table(["Run", "System", "Employer", "Posting", "What happened"], rs.slice(0, 80).map((r) => [r.id, r.job.source, clean(r.job.company.slice(0, 24)), `[${clean(r.job.title.slice(0, 40))}](${r.job.applyUrl})`, clean(r.detail.slice(0, 200))])), "");
    if (rs.length > 80) out.push(`…and ${rs.length - 80} more in summary.json.`, "");
  };
  list("Submit pressed, form refused or silent", "Engine faults: each is a form Kestrel believed complete.", runs.filter((r) => r.verdict === "rejected" || r.verdict === "pressed_silent" || r.verdict === "false_confirmation"));
  list("Filled but could not go on", "Submit switched off, no Submit recognised, an answer dropped, a CAPTCHA on the form.", runs.filter((r) => ["submit_disabled", "no_submit", "answer_dropped", "captcha", "fill_error"].includes(r.verdict)));
  list("Stopped at a step's save", "Forms with several steps. Going further needs a real save, so a signed-in, supervised run.", runs.filter((r) => r.verdict === "multi_step"));
  list("No form found, or never reported", "The posting did not lead to a form the extension could see.", runs.filter((r) => r.verdict === "no_form" || r.verdict === "timeout"));
  list("Sign-in, consent or bot check first", "Recognised and left alone.", runs.filter((r) => r.verdict === "gate"));

  const all = runs.flatMap((r) => r.blocked);
  const w = all.filter((x) => x.kind === "write");
  out.push(`## What the dry run stopped`, "");
  out.push(`- ${w.length} write requests aborted, ${w.filter((x) => x.carries || x.multipart).length} of them carrying the candidate's answers or a file (${w.filter((x) => x.nav).length} were whole-page form posts).`);
  out.push(`- ${all.filter((x) => x.kind === "read_with_answers").length} read requests aborted because their address carried the candidate's email, phone or name.`);
  out.push(`- ${all.filter((x) => x.kind === "socket").length} web-socket messages dropped; ${all.filter((x) => x.kind === "stubbed").length} requests answered locally.`);
  const hidden = runs.filter((r) => r.page?.hidden).length;
  out.push(`- ${hidden} of ${runs.filter((r) => r.page).length} tabs were in the background when they finished, as Autopilot's tabs are in a candidate's browser.`);
  const secs = runs.filter((r) => r.endedAt).map((r) => (r.endedAt! - r.startedAt) / 1000).sort((a, c) => a - c);
  if (secs.length) out.push(`- Time per posting: median ${secs[Math.floor(secs.length / 2)].toFixed(0)}s, 90th percentile ${secs[Math.floor(secs.length * 0.9)].toFixed(0)}s.`);
  out.push("");

  const failedBoards = Object.entries(discovery.sources).flatMap(([s, d]) => d.failed.map((f) => `${s}:${f.board} (${f.error})`));
  if (failedBoards.length) out.push(`## Boards that did not answer`, "", failedBoards.join(", "), "");

  const md = out.join("\n");
  writeFileSync(join(dir, "report.md"), md);
  writeFileSync(join(dir, "summary.json"), JSON.stringify({ discovery, verdicts: Object.fromEntries([...counts.entries()].map(([k, v]) => [k, v.length])), runs: runs.map(({ blocked, ...r }) => ({ ...r, writes: blocked.filter((x) => x.kind === "write").length })) }, null, 1));
  return md;
}
