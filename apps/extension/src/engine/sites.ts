import type { Profile } from "@kestrel/shared";
import type { AtsId } from "./ats";
import { UI_ATTR, isHidden, sleep, text, waitFor } from "./dom";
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

/**
 * Oracle Recruiting draws a section's address block (Country first, then the address lines once a country is set) as a
 * component of its own, after the rest of the section. Filled before it had appeared, Country was never seen and Oracle
 * refused the page: "The Country field is required" (Photon, and Subaru on its retry, 8 Nov 2026). So: let the section
 * stop growing, then let any address block draw its fields.
 */
async function prepareOracle(doc: Document): Promise<void> {
  if (!/\/apply\/section\//.test(doc.location?.pathname ?? "")) return;
  const count = () => doc.querySelectorAll("input, select, textarea, [role='combobox']").length;
  let last = -1;
  let stableSince = Date.now();
  for (const end = Date.now() + 8000; Date.now() < end; ) {
    const n = count();
    if (n !== last) { last = n; stableSince = Date.now(); }
    else if (n > 0 && Date.now() - stableSince >= 1200) break;
    await sleep(150);
  }
  const blocks = () => Array.from(doc.querySelectorAll("address-form, address-form-v2"));
  if (blocks().length) await waitFor(() => blocks().every((b) => !!b.querySelector("input, select, [role='combobox']")), 8000, 150);
}

const SITES: Partial<Record<AtsId, Site>> = {
  workday: { step: workdayStep, prepare: prepareWorkday },
  oracle: { prepare: prepareOracle },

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

/**
 * iCIMS draws the posting and the whole application inside a frame of its own (#icims_content_iframe); the page around
 * it is the employer's, with forms of its own. CAPTRUST's holds a hidden "Contact us" form (names, email, phone) that
 * Autopilot took for the application and "filled" with nothing, then stopped as ready with no button, while the real
 * posting sat unopened in the frame (8 Nov 2026). On such a page the frame is the application, never the page itself.
 */
export function icimsShell(doc: Document): boolean {
  return !!doc.querySelector("iframe#icims_content_iframe, iframe[name='icims_content_iframe']");
}

/**
 * Is a frame of this page at work on the application? Kestrel's script there puts its own panel up as soon as it meets a
 * form or an account step, and reports the run itself. FUJIFILM, URBN and H&R Block were reported "no form" by the page
 * around iCIMS's frame after a fixed 40 s, though that frame holds the email step and then the profile (8 Nov 2026). A
 * frame of another origin cannot be looked into, and does not count.
 */
export function framesAtWork(doc: Document): boolean {
  return Array.from(doc.querySelectorAll("iframe")).some((f) => {
    try { return !!f.contentDocument?.querySelector(`[${UI_ATTR}]`); } catch { return false; }
  });
}
