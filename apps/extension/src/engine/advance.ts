import { deepQueryAll, inOwnUi, isHidden, text } from "./dom";

/**
 * Finds the control that moves an application forward: "Save and Continue" on a
 * wizard, or the final Submit. Used only by Autopilot.
 *
 * Job pages often carry a second button labelled "Apply" in the header that merely
 * scrolls to the form, so labels are ranked and, among equals, the last one in the
 * document wins — the real submit sits at the bottom of the form.
 */
export interface Advance {
  el: HTMLElement;
  kind: "next" | "submit";
  /** The form keeps this button switched off until it is satisfied (Rippling): something required is still missing. */
  disabled?: boolean;
}

// "Next →", "« Back": the arrows are decoration.
const label = (b: HTMLElement) => ((b as HTMLInputElement).value || text(b) || b.getAttribute("aria-label") || "").replace(/^[\s←‹«<]+|[\s→›»>]+$/g, "").trim();
/** A button's words as the finder reads them (Autopilot keeps the Submit it pressed, to never press it twice). */
export const advanceLabel = label;

/** A button the page has switched off: pressed, it does nothing (Workday's Save and Continue while it is still at work). */
export const switchedOff = (b: HTMLElement): boolean => (b as HTMLButtonElement).disabled || b.getAttribute("aria-disabled") === "true";

export function findAdvanceButton(doc: Document): Advance | null {
  const wd = doc.querySelector<HTMLElement>("[data-automation-id='pageFooterNextButton'], [data-automation-id='bottom-navigation-next-button']");
  if (wd && !isHidden(wd)) return { el: wd, kind: /submit/i.test(text(wd)) ? "submit" : "next" };
  // Dayforce names its footer button; its three sub-forms each have an "Update" button that is neither.
  const df = doc.querySelector<HTMLElement>("button[test-id='application-next-step']");
  if (df && !isHidden(df) && !(df as HTMLButtonElement).disabled) return { el: df, kind: /submit/i.test(label(df)) ? "submit" : "next" };

  // Some forms draw their submit control as a link that goes nowhere (JazzHR's "Submit Application").
  const CONTROLS = "button, input[type='submit'], [role='button'], form a[href='#'], form a:not([href])";
  const page = pick(Array.from(doc.querySelectorAll<HTMLElement>(CONTROLS)));
  if (page) return page;
  // A design system's own button keeps its <button> in its shadow root, its words slotted in: SmartRecruiters' <spl-button>
  // "Next". Sportradar, Mirantis and Versant were filled whole and stopped on "no button" (8 Nov 2026). Looked for only
  // when the page itself offers nothing, so no other form's choice changes.
  return pick(deepQueryAll<HTMLElement>(doc, CONTROLS));
}

/** A button that moves a form on a page (never a bare "Review", never a link): "Save & Next", "Continue to review"… */
const NEXT = /^(next|continue|save (and|&) continue|save (and|&) next|proceed|next step|next page|continue to (review|next step)|review (your |my )?application|continue application)$/i;

function pick(found: HTMLElement[]): Advance | null {
  const off = switchedOff;
  const all = found.filter((b) => !inOwnUi(b) && !isHidden(b));
  const buttons = all.filter((b) => !off(b));
  const inForm = (b: HTMLElement) => !!b.closest("form")?.querySelector("input:not([type='hidden']), textarea, select");
  const rank = (b: HTMLElement): number => {
    const l = label(b);
    // A link has to say outright that it sends the application, and sit in the form it sends.
    if (b.tagName === "A") return inForm(b) && /^(submit|send|complete) (your |my )?application$/i.test(l) ? 3 : 0;
    if (/^submit( (your |my )?application)?$/i.test(l)) return 4;
    if (/^(send application|complete application|finish( application)?)$/i.test(l)) return 3;
    // A bare "Apply" or "Send" only counts when it is the form's own submit control.
    if (/^(apply( now)?|send)$/i.test(l) && inForm(b) && ((b as HTMLButtonElement).type === "submit" || b.tagName === "INPUT")) return 2;
    return 0;
  };
  let best: HTMLElement | null = null;
  let bestRank = 0;
  for (const b of buttons) {
    const r = rank(b);
    if (r && r >= bestRank) { best = b; bestRank = r; } // >= : later in the document wins a tie
  }
  if (best) return { el: best, kind: "submit" };

  // iCIMS saves the candidate's profile with "Submit Profile" ("Update Profile" for one already there) and then shows the
  // application's own steps: a step, not the application's submit. Neither was known, and both ICE runs stopped at their
  // filled profile with "no button" (8 Nov 2026). Its "Finish Later" is never pressed.
  const profile = (b: HTMLElement) => /^(submit|update) profile$/i.test(label(b)) && (b.tagName !== "A" || (b.getAttribute("role") === "button" && inForm(b)));
  const isNext = (b: HTMLElement) => b.tagName !== "A" && NEXT.test(label(b));
  const next = buttons.filter((b) => isNext(b) || profile(b)).pop();
  if (next) return { el: next, kind: "next" };
  // Nothing can be pressed. If the form's own submit is there but switched off, say so rather than "no button"; and a Next
  // switched off is a step still wanting an answer, not a finished form ("Filled. Review it and submit": agent, 9 Nov 2026).
  const blocked = all.filter((b) => off(b) && rank(b) > 0).pop();
  if (blocked) return { el: blocked, kind: "submit", disabled: true };
  const nextOff = all.filter((b) => off(b) && isNext(b)).pop();
  return nextOff ? { el: nextOff, kind: "next", disabled: true } : null;
}
