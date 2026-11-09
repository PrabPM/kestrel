import { sectionKind, type Profile } from "@kestrel/shared";
import { byId, click, isHidden, sleep, text, waitFor } from "./dom";

/**
 * Workday specifics that are not "how to write one control":
 *  - which wizard step we are on, and
 *  - opening the right number of Work Experience / Education blocks before filling.
 *
 * Built from documented `data-automation-id` hooks (see docs/ATS-SUPPORT.md);
 * exercised against the behavioural simulator in test/fixtures/workday.
 */

export function workdayStep(doc: Document): string | null {
  const active = doc.querySelector("[data-automation-id='progressBarActiveStep']");
  if (!active) return null;
  // Two labels on a live tenant, the first for screen readers: "current step 3 of 6" + "My Experience".
  const labels = Array.from(active.querySelectorAll("label")).map((l) => text(l)).filter(Boolean);
  const label = (labels.length ? labels.join(" ") : text(active)).replace(/^current step \d+ of \d+\s*/i, "").replace(/^step \d+ of \d+\s*/i, "");
  return label || null;
}

const MAX_BLOCKS = { experience: 5, education: 3 } as const;

const SECTIONS = [
  {
    kind: "experience" as const,
    container: "[data-automation-id='workExperienceSection'], [aria-labelledby='Work-Experience-section']",
    heading: /^work experience$/i,
    block: /^(workExperience-\d+|Work-Experience-\d+-panel)$/,
  },
  {
    kind: "education" as const,
    container: "[data-automation-id='educationSection'], [aria-labelledby='Education-section']",
    heading: /^education$/i,
    block: /^(education-\d+|Education-\d+-panel)$/,
  },
];

function findSection(doc: Document, s: (typeof SECTIONS)[number]): HTMLElement | null {
  const direct = doc.querySelector<HTMLElement>(s.container);
  if (direct) return direct;
  // Tenants rename the sections ("Where have you worked?", "Schools Attended"); the group's label id still ends "-section".
  for (const g of Array.from(doc.querySelectorAll<HTMLElement>("[role='group'][aria-labelledby$='-section']"))) {
    if (!addButton(g)) continue;
    if (renamedKind(g) === s.kind) return g;
  }
  // Older tenants: an <h3>/<h4> heading followed by the Add button in the same block.
  const h = Array.from(doc.querySelectorAll<HTMLElement>("h2, h3, h4, legend")).find((n) => s.heading.test(text(n)));
  for (let n: HTMLElement | null = h ?? null, d = 0; n && d < 4; n = n.parentElement, d++) {
    if (addButton(n)) return n;
  }
  return null;
}

/** Which repeating section a renamed Workday group is: by the blocks already in it, else by its heading. */
function renamedKind(g: HTMLElement): "experience" | "education" | null {
  if (g.querySelector("[id^='workExperience-']")) return "experience";
  if (g.querySelector("[id^='education-']")) return "education";
  const head = text(byId(g, g.getAttribute("aria-labelledby") || "")) || text(g.querySelector("h2, h3, h4"));
  const known = sectionKind(head);
  if (known) return known;
  if (/language|website|skill|social|certif|licen[cs]e|award|publication|reference/i.test(head)) return null;
  if (/\b(work|worked|employ\w*|jobs?|positions?|career)\b/i.test(head)) return "experience";
  if (/school|educat|degree|universit|college|academ|stud(y|ies)/i.test(head)) return "education";
  return null;
}

function addButton(section: HTMLElement): HTMLButtonElement | null {
  const buttons = Array.from(section.querySelectorAll<HTMLButtonElement>("button")).filter((b) => !isHidden(b) && !b.disabled);
  return (
    buttons.find((b) => /^add( another)?$/i.test(text(b)) || /^add\b/i.test(b.getAttribute("aria-label") || "") || /^(add|add-button)$/i.test(b.getAttribute("data-automation-id") || "")) ?? null
  );
}

/**
 * A Workday step draws its fields seconds after its header and progress bar: GE HealthCare's "My Information" had none
 * after 5 s and all of them after 9 s, in a tab in front (a background tab is slower still). Filled before that, the step
 * was empty, Save and Continue was refused, and Autopilot stopped with "Could not move to the next step" (11 of 23
 * Workday applications, 8 Nov 2026). So: wait until the step has controls of its own and has stopped growing, or shows
 * its Submit (the Review step has no fields).
 */
async function workdayRendered(doc: Document): Promise<void> {
  if (!doc.querySelector("[data-automation-id='progressBarActiveStep']")) return;
  // (Kestrel's own panel lives in a shadow root, which these queries do not enter.)
  // (Nor the sign-up form, still in the page for a moment after the account is made: Stanley Black & Decker's step was
  // filled while only its "By creating an account…" box was there.)
  // (Nor the header's language list, a listbox button on every page, nor the bot trap the sign-up form leaves outside its
  // own block: with those two an empty step counted as drawn after 1.5 s.)
  const controls = () => Array.from(doc.querySelectorAll<HTMLElement>("input:not([type='hidden']), textarea, select, button[aria-haspopup='listbox']"))
    .filter((c) => !c.closest("[role='dialog'], [aria-modal='true'], [data-automation-id*='signIn'], [data-automation-id*='createAccount'], header, [data-automation-id='header'], [data-automation-id='utilityButtonBar'], [data-automation-id='beecatcher']") && !isHidden(c)).length;
  const review = () => Array.from(doc.querySelectorAll("button")).some((b) => /^submit$/i.test(text(b)));
  let last = -1;
  let since = Date.now();
  for (const end = Date.now() + 20_000; Date.now() < end; ) {
    const n = controls();
    if (n !== last) { last = n; since = Date.now(); }
    else if ((n >= 2 && Date.now() - since >= 1500) || review()) return;
    await sleep(200);
  }
}

/** Waits for the step to be drawn, then clicks "Add" until the page has one block per profile entry (capped). Never removes blocks. */
export async function prepareWorkday(doc: Document, profile: Profile): Promise<void> {
  await workdayRendered(doc);
  for (const s of SECTIONS) {
    const want = Math.min(s.kind === "experience" ? profile.experience.length : profile.education.length, MAX_BLOCKS[s.kind]);
    const section = findSection(doc, s);
    if (!section || !want) continue;
    // Exact-match the block ids: fields inside a block carry ids with the same prefix.
    const count = () =>
      Array.from(section.querySelectorAll<HTMLElement>("[data-automation-id], [role='group'][aria-labelledby]"))
        .filter((el) => s.block.test(el.getAttribute("data-automation-id") || "") || (el.getAttribute("role") === "group" && (s.block.test(el.getAttribute("aria-labelledby") || "") || /-\d+-panel$/.test(el.getAttribute("aria-labelledby") || "")))).length;
    for (let guard = 0; count() < want && guard < MAX_BLOCKS[s.kind]; guard++) {
      const before = count();
      const btn = addButton(section);
      if (!btn) break;
      click(btn);
      const grew = await waitFor(() => count() > before, 2000);
      if (!grew) break;
    }
  }
}

/**
 * The fields a refused step names, as the labels of the step's own fields, so the next fill enters them afresh. Workday's
 * summary row is "Error-" + the field's label + what is wrong with it ("Error-Facebook Invalid URL", Q2; "Error-What is your
 * desired hourly pay rate…? The number entered is too large.", Belron, 8 Nov 2026): compared whole with the labels, it
 * matched none, and the refused answer was kept as it was. The longest label the row starts with is the field.
 */
export function refusedLabels(said: string[], labels: string[]): string[] {
  return [...new Set(refusedWith(said, labels).map((r) => r.label))];
}

/**
 * The same, with what the row says is wrong with each field ("The number entered is too large."): the agent is shown it
 * against the field it refused, so it can put that one right (agent, 9 Nov 2026). message is "" where the row says nothing more.
 */
export function refusedWith(said: string[], labels: string[]): Array<{ label: string; message: string }> {
  const plain = (t: string) => t.replace(/\*/g, "").replace(/\s+/g, " ").trim().toLowerCase();
  const known = [...new Set(labels.map(plain).filter(Boolean))].sort((a, b) => b.length - a.length);
  const out: Array<{ label: string; message: string }> = [];
  for (const s of said) {
    const row = s.replace(/^Error-/, "").replace(/\s+/g, " ").trim();
    if (!row) continue;
    const p = plain(row);
    const k = known.find((x) => p === x || p.startsWith(`${x} `) || p.startsWith(`${x}:`));
    const label = labels.find((l) => plain(l) === k);
    if (out.some((o) => o.label === (label ?? row))) continue;
    // The row less the label's own words (its length, as the label is matched by its start).
    const message = label && k ? row.replace(/\*/g, "").replace(/\s+/g, " ").trim().slice(k.length).replace(/^[\s:.-]+/, "").trim() : "";
    out.push({ label: label ?? row, message });
  }
  return out;
}

/**
 * Workday's own failure to draw a step: "Something went wrong. Please refresh the page and then try again. Error Code:
 * VPS|…", under the step bar where the step's fields belong. 38 runs in a row stopped there right after signing in, as
 * "The step did not finish loading" (round 4, 8 Nov 2026: Synechron, GSK, Barclays…); the same page reloaded drew its step
 * at once. Read as text: the message has no automation id of its own.
 */
/**
 * A date still to type on this Workday step, or one typed and refused (`refused`). Workday takes a typed date only when focus
 * leaves its box, and focus does not move in a tab Chrome is not drawing: Recar's Self Identify "Date" showed 11/8/2026, was
 * never taken, and the step was refused twice ("The field Date is required", 8 Nov 2026).
 */
export function workdayDateToType(doc: Document, refused = false): boolean {
  return Array.from(doc.querySelectorAll<HTMLInputElement>("input[data-automation-id^='dateSection']")).some((i) => (refused || !i.value) && !isHidden(i));
}

export function workdayAsksRefresh(doc: Document): boolean {
  const flow = doc.querySelector("[data-automation-id='applyFlowPage']") ?? doc.body;
  const t = (flow?.textContent ?? "").replace(/\s+/g, " ");
  return /something went wrong/i.test(t) && /refresh the page/i.test(t);
}

/**
 * Workday's Candidate Home ("…/userHome"), where its account-activation link, or a sign-in from the page's header, can
 * leave the candidate: no form there, and not the posting either (Flutter, 8 Nov 2026: reported as "No application form
 * was found", on a Candidate Home listing one active application, for this job). "listed" when it names an application to
 * this job (sent, or a draft: the candidate's to check, never one to make again), "elsewhere" when it does not, null on
 * any other page.
 */
export function candidateHome(doc: Document, title: string): "listed" | "elsewhere" | null {
  if (!/\/userHome\/?$/i.test(doc.location?.pathname ?? "")) return null;
  const words = (s: string) => s.replace(/\s+/g, " ").trim().toLowerCase();
  const want = words(title);
  const page = words((doc.body as HTMLElement | null)?.innerText ?? doc.body?.textContent ?? "");
  return want && page.includes(want) ? "listed" : "elsewhere";
}
