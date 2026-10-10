import type { Profile } from "@kestrel/shared";
import type { AtsId } from "./ats";
import { isHidden, text } from "./dom";
import { prepareWorkday, workdayStep } from "./workday";

/**
 * The few things that differ per applicant-tracking system and are not "how to find a label" or
 * "how to write a control": which wizard step is on screen, which repeating blocks to open before
 * filling, and what an unlabelled upload is for. Everything else stays in discover.ts / drivers.ts.
 */
interface Site {
  /** Name of the wizard step on screen, for forms that swap steps without loading a new page. */
  step?(doc: Document): string | null;
  /** Open the work / education blocks the profile needs. Never removes anything. */
  prepare?(doc: Document, profile: Profile): Promise<void>;
  /** What an upload control with no usable label is for. */
  fileRole?(input: HTMLInputElement): "resume" | "cover_letter" | null;
}

const SITES: Partial<Record<AtsId, Site>> = {
  workday: { step: workdayStep, prepare: prepareWorkday },

  dayforce: {
    // Candidate Info → Questionnaire → Submit; the current one carries the "current step" icon.
    step(doc) {
      const cur = doc.querySelector("[test-id='current-step-icon']")?.closest("[test-id^='application-progress-step-']");
      const fromId = (cur?.getAttribute("test-id") || "").replace("application-progress-step-", "").replace(/-/g, " ").trim();
      return fromId || text(doc.querySelector("[test-id='application-step-title']")) || null;
    },
  },

  jobvite: {
    // Step 1 of N: the form shows "Next" until the last step, where "Send Application" replaces it.
    step(doc) {
      const next = doc.querySelector<HTMLElement>("button[aria-label='Next']");
      const send = doc.querySelector<HTMLElement>("button[aria-label='Send Application']");
      if (!next && !send) return null;
      const heads = Array.from(doc.querySelectorAll<HTMLElement>(".jv-apply-step .jv-step-header, .jv-apply-section .jv-step-header")).filter((h) => !isHidden(h)).map((h) => text(h).replace(/\*$/, "").trim()).filter(Boolean);
      return heads[0] || null;
    },
    // The visible control is a menu button; the file itself goes into a hidden input kept outside the form.
    fileRole(input) {
      if (input.id === "file-input-0") return "resume";
      if (input.id === "file-input-1") return "cover_letter";
      return null;
    },
  },

  paylocity: {
    // "Step 1 of 4" above a progress bar; the steps have no names.
    step(doc) {
      return /step \d+ of \d+/i.exec(text(doc.querySelector(".progress-header")))?.[0] ?? null;
    },
  },

  taleo: {
    // Taleo Business Edition keeps every step in the page and shows one.
    step(doc) {
      const active = doc.querySelector(".oracletaleocwsv2-step.oracletaleocwsv2-active, .oracletaleocwsv2-wizard-step.active");
      return active ? text(active.querySelector("h1, h2, h3, legend, .oracletaleocwsv2-step-title")) || active.id || null : null;
    },
  },
};

export function currentStep(doc: Document, ats: AtsId): string | null {
  return SITES[ats]?.step?.(doc) ?? null;
}

export async function prepareSite(doc: Document, ats: AtsId, profile: Profile): Promise<void> {
  await SITES[ats]?.prepare?.(doc, profile);
}

export function fileRole(input: HTMLInputElement, ats: AtsId): "resume" | "cover_letter" | null {
  return SITES[ats]?.fileRole?.(input) ?? null;
}
