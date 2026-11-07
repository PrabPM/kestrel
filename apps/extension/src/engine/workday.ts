import { sectionKind, type Profile } from "@kestrel/shared";
import { byId, click, isHidden, text, waitFor } from "./dom";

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

/** Clicks "Add" until the page has one block per profile entry (capped). Never removes blocks. */
export async function prepareWorkday(doc: Document, profile: Profile): Promise<void> {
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
