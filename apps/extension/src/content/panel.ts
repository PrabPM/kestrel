import type { Bootstrap } from "@kestrel/shared";
import type { AtsInfo, FillReport, JobMeta, ReportItem, Status } from "../engine";
import { UI_ATTR } from "../engine/dom";
import { panelCounts } from "./counts";

/**
 * The in-page panel. Rendered inside a shadow root so the host page's CSS and
 * ours cannot collide; rebuilt from state on every change (it is small).
 */

export interface PanelState {
  open: boolean;
  phase: "loading" | "disconnected" | "blocked" | "ready" | "filling" | "done" | "error";
  error?: string;
  boot?: Bootstrap;
  ats: AtsInfo;
  job: JobMeta;
  step: string | null;
  report?: FillReport;
  drafting: boolean;
  continuous: boolean;
  /** Press Next on a multi-step form once a step is complete. Never Submit. */
  advance: boolean;
  logged:"" | "saved" | "applied";
  notice?: string;
  /** Something on this page only the candidate may do (choose a password, accept a notice). */
  gate?: string;
  /** A code the site emailed at Submit: being looked for in Gmail, found (shown masked, entered when the candidate presses), or not found. */
  otp?: { state: "waiting" | "found" | "none"; hint?: string; reason?: string };
}

export interface PanelActions {
  toggle(): void;
  fill(): void;
  connect(): void;
  draft(): void;
  /** Types the security code Kestrel found in Gmail and presses the page's button. */
  enterCode(): void;
  insert(uid: string, text: string): void;
  dismiss(uid: string): void;
  reveal(uid: string): void;
  log(status: "saved" | "applied"): void;
  setContinuous(on: boolean): void;
  setAdvance(on: boolean): void;
  openApp(path: string): void;
}

const CSS = `
:host { all: initial; }
* { box-sizing: border-box; }
.root { --ink:#171a1f; --mute:#5c6470; --paper:#fbf8f3; --line:#e4ddd2; --rust:#c4501b; --rust-d:#a23f12; --green:#2f7d4f; --amber:#a86a12; --blue:#2c5f8a; --red:#b3261e;
  font: 13px/1.45 ui-sans-serif, system-ui, -apple-system, "Segoe UI", Roboto, sans-serif; color: var(--ink); }
.tab { position: fixed; right: 0; top: 38%; z-index: 2147483646; display:flex; align-items:center; gap:6px; padding: 10px 8px 10px 10px; border: 0; cursor: pointer;
  background: var(--ink); color: #fff; border-radius: 10px 0 0 10px; font: 600 12px/1 ui-sans-serif, system-ui, sans-serif; box-shadow: 0 4px 18px rgba(0,0,0,.25); writing-mode: vertical-rl; letter-spacing:.04em; }
.tab .dot { width: 8px; height: 8px; border-radius: 50%; background: var(--rust); }
.tab .n { writing-mode: horizontal-tb; background: var(--rust); border-radius: 9px; padding: 2px 6px; font-size: 11px; }
.panel { position: fixed; right: 12px; top: 12px; bottom: 92px; width: 352px; max-width: calc(100vw - 24px); z-index: 2147483647; display:flex; flex-direction:column;
  background: var(--paper); border: 1px solid var(--line); border-radius: 14px; box-shadow: 0 18px 60px rgba(23,26,31,.28); overflow: hidden; }
header { padding: 14px 16px 12px; background: var(--ink); color: #fff; }
header .row { display:flex; align-items:center; justify-content:space-between; gap: 8px; }
.brand { font: 700 15px/1 ui-serif, Georgia, serif; letter-spacing:.01em; display:flex; align-items:center; gap:8px; }
.brand i { width: 10px; height: 10px; background: var(--rust); border-radius: 2px; transform: rotate(45deg); display:inline-block; }
.x { background: transparent; border: 0; color: #c9ced6; font-size: 18px; cursor: pointer; padding: 0 2px; line-height: 1; }
.job { margin-top: 10px; font-weight: 600; font-size: 14px; }
.sub { color: #b9c0ca; font-size: 12px; margin-top: 2px; }
.badge { display:inline-block; padding: 2px 7px; border-radius: 999px; font-size: 11px; font-weight: 600; background: rgba(255,255,255,.14); color:#fff; }
.body { flex: 1; overflow: auto; padding: 14px 16px; }
.btn { appearance: none; border: 1px solid var(--line); background: #fff; color: var(--ink); border-radius: 9px; padding: 8px 12px; font: 600 13px/1.2 inherit; cursor: pointer; }
.btn:hover { border-color: #cfc6b8; }
.btn.primary { background: var(--rust); border-color: var(--rust); color: #fff; width: 100%; padding: 11px 12px; font-size: 14px; }
.btn.primary:hover { background: var(--rust-d); }
.btn.small { padding: 5px 9px; font-size: 12px; border-radius: 7px; }
.btn[disabled] { opacity: .55; cursor: default; }
.stats { display:grid; grid-template-columns: repeat(4, 1fr); gap: 6px; margin: 12px 0 4px; }
.stat { background:#fff; border:1px solid var(--line); border-radius: 9px; padding: 7px 4px; text-align:center; }
.stat b { display:block; font-size: 17px; line-height: 1.1; } .stat span { font-size: 10.5px; color: var(--mute); }
.stat.ok b { color: var(--green); } .stat.you b { color: var(--amber); } .stat.sug b { color: var(--blue); } .stat.bad b { color: var(--red); }
details { margin-top: 12px; } summary { cursor: pointer; font-weight: 700; font-size: 12px; text-transform: uppercase; letter-spacing: .05em; color: var(--mute); list-style: none; display:flex; justify-content:space-between; }
summary::-webkit-details-marker { display:none; } summary::after { content: "▸"; } details[open] summary::after { content: "▾"; }
.item { background:#fff; border:1px solid var(--line); border-left: 3px solid var(--line); border-radius: 8px; padding: 8px 10px; margin-top: 6px; }
.item.needs_you { border-left-color: var(--amber); } .item.suggested { border-left-color: var(--blue); } .item.failed { border-left-color: var(--red); }
.item.filled, .item.kept { border-left-color: var(--green); }
.q { font-weight: 600; cursor: pointer; } .q:hover { text-decoration: underline; }
.q .req { color: var(--rust); margin-left: 2px; }
.why { color: var(--mute); font-size: 12px; margin-top: 2px; }
.val { color: var(--mute); font-size: 12px; margin-top: 2px; overflow-wrap: anywhere; }
.sugg { margin-top: 6px; background: #f3f7fb; border: 1px solid #d5e2ee; border-radius: 6px; padding: 6px 8px; font-size: 12px; white-space: pre-wrap; max-height: 120px; overflow: auto; }
.acts { display:flex; gap: 6px; margin-top: 6px; align-items:center; }
.src { font-size: 10.5px; text-transform: uppercase; letter-spacing: .05em; color: var(--blue); font-weight: 700; }
.note { background:#fff; border:1px dashed var(--line); border-radius: 9px; padding: 9px 10px; margin-top: 10px; color: var(--mute); font-size: 12px; }
.note.err { border-color: #e7b9b5; color: var(--red); background: #fdf3f2; }
.note.ok { border-color: #bcdcc8; color: var(--green); background: #f1f8f3; }
footer { border-top: 1px solid var(--line); padding: 10px 16px 12px; background: #fff; }
footer .row { display:flex; gap: 8px; } footer .btn { flex: 1; }
.fine { color: var(--mute); font-size: 11px; margin-top: 8px; text-align:center; }
label.toggle { display:flex; align-items:center; gap: 6px; font-size: 12px; color: var(--mute); margin-top: 8px; cursor: pointer; }
`;

type Child = Node | string | null | undefined | false;
function h<K extends keyof HTMLElementTagNameMap>(tag: K, attrs: Record<string, unknown> = {}, ...kids: Child[]): HTMLElementTagNameMap[K] {
  const el = document.createElement(tag);
  for (const [k, v] of Object.entries(attrs)) {
    if (v == null || v === false) continue;
    if (k.startsWith("on") && typeof v === "function") el.addEventListener(k.slice(2), v as EventListener);
    else if (k === "class") el.className = String(v);
    else el.setAttribute(k, v === true ? "" : String(v));
  }
  for (const k of kids) if (k) el.append(k);
  return el;
}

const GROUPS: Array<{ status: Status[]; title: string; open: boolean }> = [
  { status: ["needs_you"], title: "Needs you", open: true },
  { status: ["suggested"], title: "Suggestions to review", open: true },
  { status: ["unanswered"], title: "Not answered", open: true },
  { status: ["failed"], title: "Could not fill", open: true },
  { status: ["filled", "kept"], title: "Filled", open: false },
];

export class Panel {
  private host: HTMLElement;
  private root: HTMLElement;
  private openGroups = new Map<string, boolean>();

  constructor(private actions: PanelActions) {
    this.host = document.createElement("div");
    this.host.setAttribute(UI_ATTR, "");
    const shadow = this.host.attachShadow({ mode: "open" });
    shadow.append(h("style", {}, CSS));
    this.root = h("div", { class: "root" });
    shadow.append(this.root);
    document.documentElement.append(this.host);
  }

  destroy() { this.host.remove(); }

  /** Apps that hydrate the whole document (Remix, Next) can drop foreign nodes under <html>; put ours back. */
  ensureAttached() { if (!this.host.isConnected) document.documentElement.append(this.host); }

  render(s: PanelState) {
    this.ensureAttached();
    const attention = s.report ? s.report.stats.needsYou + s.report.stats.suggested + s.report.stats.unanswered + s.report.stats.failed : 0;
    this.root.replaceChildren(
      s.open
        ? this.panel(s)
        : h("button", { class: "tab", "data-testid": "kestrel-tab", title: "Open Kestrel", onclick: () => this.actions.toggle() },
            h("span", { class: "dot" }), "Kestrel", s.report ? h("span", { class: "n" }, String(attention)) : null),
    );
  }

  private panel(s: PanelState): HTMLElement {
    const a = this.actions;
    const tier = s.ats.tier === "verified" ? "" : s.ats.tier === "modeled" ? " · beta" : s.ats.id === "generic" ? "" : " · basic";
    return h("div", { class: "panel", role: "dialog", "aria-label": "Kestrel autofill" },
      h("header", {},
        h("div", { class: "row" },
          h("div", { class: "brand" }, h("i", {}), "Kestrel"),
          h("div", {}, h("span", { class: "badge" }, `${s.ats.name}${tier}`), " ", h("button", { class: "x", "aria-label": "Close", onclick: () => a.toggle() }, "×"))),
        h("div", { class: "job" }, s.job.title || "Job application"),
        h("div", { class: "sub" }, [s.job.company, s.step ? `Step: ${s.step}` : s.job.location].filter(Boolean).join(" · "))),
      h("div", { class: "body" }, ...this.body(s)),
      s.phase === "done" || s.phase === "ready" || s.phase === "filling"
        ? h("footer", {},
            h("div", { class: "row" },
              h("button", { class: "btn", disabled: s.logged !== "", onclick: () => a.log("saved") }, s.logged === "saved" ? "Saved ✓" : "Save job"),
              h("button", { class: "btn", "data-testid": "kestrel-applied", disabled: s.logged === "applied", onclick: () => a.log("applied") }, s.logged === "applied" ? "In your tracker ✓" : "Mark as applied")),
            h("div", { class: "fine" }, "Kestrel fills. Autopilot runs submit it for you."))
        : null,
    );
  }

  private body(s: PanelState): Child[] {
    const a = this.actions;
    if (s.phase === "loading") return [h("div", { class: "note" }, "Loading your profile…")];
    if (s.phase === "blocked") return [h("div", { class: "note" }, `Kestrel does not automate ${s.ats.name}. Its terms prohibit extensions that act on your behalf, and accounts get restricted for it. Open the employer's own application page and Kestrel will fill that instead.`)];
    if (s.phase === "disconnected") {
      return [
        h("p", {}, "Connect this extension to your Kestrel account to fill applications from your profile."),
        h("button", { class: "btn primary", onclick: () => a.connect() }, "Connect Kestrel"),
        s.error ? h("div", { class: "note err" }, s.error) : null,
      ];
    }
    if (s.phase === "error") return [h("div", { class: "note err" }, s.error || "Something went wrong."), h("button", { class: "btn", style: "margin-top:10px", onclick: () => a.fill() }, "Try again")];

    const out: Child[] = [];
    const who = s.boot ? `${s.boot.profile.basics.firstName} ${s.boot.profile.basics.lastName}`.trim() || s.boot.user.email : "";
    out.push(h("button", { class: "btn primary", "data-testid": "kestrel-fill", disabled: s.phase === "filling", onclick: () => a.fill() },
      s.phase === "filling" ? "Filling…" : s.report ? "Fill again" : s.step ? "Autofill this step" : "Autofill this page"));
    out.push(h("div", { class: "why", style: "margin-top:6px" }, `As ${who}${s.boot?.resume ? ` · ${s.boot.resume.filename}` : " · no resume uploaded"}`));
    if (s.ats.id === "workday" || s.step) {
      out.push(h("label", { class: "toggle" }, (() => { const c = h("input", { type: "checkbox", onchange: (e: Event) => a.setContinuous((e.target as HTMLInputElement).checked) }); c.checked = s.continuous; return c; })(), "Fill each new step automatically"));
      out.push(h("label", { class: "toggle", "data-testid": "kestrel-advance" }, (() => { const c = h("input", { type: "checkbox", onchange: (e: Event) => a.setAdvance((e.target as HTMLInputElement).checked) }); c.checked = s.advance; return c; })(), "Press Next for me when a step is complete (never Submit)"));
    }
    if (s.notice) out.push(h("div", { class: "note ok" }, s.notice));
    if (s.gate) out.push(h("div", { class: "note", "data-testid": "kestrel-gate" }, s.gate));
    if (s.otp?.state === "waiting") out.push(h("div", { class: "note", "data-testid": "kestrel-otp" }, "Looking for the security code in your Gmail…"));
    if (s.otp?.state === "none") out.push(h("div", { class: "note", "data-testid": "kestrel-otp" }, s.otp.reason || "No security code was found in your Gmail. Type the code from the email yourself."));
    if (s.otp?.state === "found") {
      out.push(h("div", { class: "note", "data-testid": "kestrel-otp" }, `The site emailed a security code to finish this application, and Kestrel found it in your Gmail (${s.otp.hint ?? ""}).`));
      out.push(h("button", { class: "btn primary", style: "width:100%;margin-top:6px", "data-testid": "kestrel-otp-enter", onclick: () => a.enterCode() }, "Enter the code"));
    }
    if (s.error) out.push(h("div", { class: "note err" }, s.error));
    if (!s.report) {
      out.push(h("div", { class: "note" }, "Eligibility, demographic and consent questions are filled only from answers you set yourself. Anything Kestrel is unsure about is listed here instead of guessed."));
      return out;
    }

    const c = panelCounts(s.report);
    out.push(h("div", { class: "stats", "data-testid": "kestrel-stats" },
      h("div", { class: "stat ok" }, h("b", {}, String(c.filled)), h("span", {}, "filled")),
      h("div", { class: "stat you" }, h("b", {}, String(c.needYou)), h("span", {}, "need you")),
      h("div", { class: "stat sug" }, h("b", {}, String(c.review)), h("span", {}, "to review")),
      h("div", { class: "stat bad" }, h("b", {}, String(c.failed)), h("span", {}, "failed"))));

    const draftable = s.report.items.filter((i) => i.status === "unanswered" && i.key === "custom" && !i.sensitive && i.kind !== "checkbox_group" && i.kind !== "file");
    if (draftable.length) {
      const ai = s.boot?.ai;
      out.push(h("button", { class: "btn", style: "width:100%;margin-top:8px", "data-testid": "kestrel-draft", disabled: s.drafting || !ai?.enabled, onclick: () => a.draft() },
        s.drafting ? "Drafting from your profile…" : `Draft ${draftable.length} answer${draftable.length > 1 ? "s" : ""} from my profile`));
      if (!ai?.enabled) out.push(h("div", { class: "why" }, "AI drafting is not configured on this Kestrel server."));
      else if (ai.draftsLeft != null) out.push(h("div", { class: "why" }, `${ai.draftsLeft} free drafts left this week`));
    }

    for (const g of GROUPS) {
      const items = s.report.items.filter((i) => g.status.includes(i.status));
      if (!items.length) continue;
      const d = h("details", {}, h("summary", {}, `${g.title} (${items.length})`), ...items.map((i) => this.item(i)));
      d.open = this.openGroups.get(g.title) ?? g.open;
      d.addEventListener("toggle", () => this.openGroups.set(g.title, d.open));
      out.push(d);
    }
    return out;
  }

  private item(i: ReportItem): HTMLElement {
    const a = this.actions;
    const kids: Child[] = [
      h("div", { class: "q", title: "Show on page", onclick: () => a.reveal(i.uid) }, (i.section ? `${i.section} · ` : "") + (i.label.length > 110 ? i.label.slice(0, 110) + "…" : i.label), i.required ? h("span", { class: "req" }, "*") : null),
    ];
    if (i.status === "filled" || i.status === "kept") {
      kids.push(h("div", { class: "val" }, `${i.status === "kept" ? "Already had: " : ""}${(i.value || "").slice(0, 140)}${i.source === "memory" ? " · from your saved answers" : ""}`));
    } else if (i.status === "suggested" && i.suggestion) {
      kids.push(h("div", { class: "sugg" }, i.suggestion));
      kids.push(h("div", { class: "acts" },
        h("button", { class: "btn small", "data-testid": "kestrel-insert", onclick: () => a.insert(i.uid, i.suggestion!) }, "Insert"),
        h("button", { class: "btn small", onclick: () => a.dismiss(i.uid) }, "Dismiss"),
        h("span", { class: "src" }, i.source === "ai" ? "AI draft · check it" : i.source === "memory" ? "Saved answer" : "")));
      if (i.reason) kids.push(h("div", { class: "why" }, i.reason));
    } else if (i.reason) {
      kids.push(h("div", { class: "why" }, i.reason));
    }
    return h("div", { class: `item ${i.status}`, "data-uid": i.uid }, ...kids);
  }
}
