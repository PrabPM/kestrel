import { inOwnUi, isHidden, text } from "./dom";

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

export function findAdvanceButton(doc: Document): Advance | null {
  const wd = doc.querySelector<HTMLElement>("[data-automation-id='pageFooterNextButton'], [data-automation-id='bottom-navigation-next-button']");
  if (wd && !isHidden(wd)) return { el: wd, kind: /submit/i.test(text(wd)) ? "submit" : "next" };
  // Dayforce names its footer button; its three sub-forms each have an "Update" button that is neither.
  const df = doc.querySelector<HTMLElement>("button[test-id='application-next-step']");
  if (df && !isHidden(df) && !(df as HTMLButtonElement).disabled) return { el: df, kind: /submit/i.test(label(df)) ? "submit" : "next" };

  const off = (b: HTMLElement) => (b as HTMLButtonElement).disabled || b.getAttribute("aria-disabled") === "true";
  const all = Array.from(doc.querySelectorAll<HTMLElement>("button, input[type='submit'], [role='button']")).filter((b) => !inOwnUi(b) && !isHidden(b));
  const buttons = all.filter((b) => !off(b));
  const inForm = (b: HTMLElement) => !!b.closest("form")?.querySelector("input:not([type='hidden']), textarea, select");
  const rank = (b: HTMLElement): number => {
    const l = label(b);
    if (/^submit( (your |my )?application)?$/i.test(l)) return 4;
    if (/^(send application|complete application|finish( application)?)$/i.test(l)) return 3;
    // A bare "Apply" only counts when it is the form's own submit control.
    if (/^apply( now)?$/i.test(l) && inForm(b) && ((b as HTMLButtonElement).type === "submit" || b.tagName === "INPUT")) return 2;
    return 0;
  };
  let best: HTMLElement | null = null;
  let bestRank = 0;
  for (const b of buttons) {
    const r = rank(b);
    if (r && r >= bestRank) { best = b; bestRank = r; } // >= : later in the document wins a tie
  }
  if (best) return { el: best, kind: "submit" };

  const next = buttons.filter((b) => /^(next|continue|save (and|&) continue|save and next|proceed|next step)$/i.test(label(b))).pop();
  if (next) return { el: next, kind: "next" };
  // Nothing can be pressed. If the form's own submit is there but switched off, say so rather than "no button".
  const blocked = all.filter((b) => off(b) && rank(b) > 0).pop();
  return blocked ? { el: blocked, kind: "submit", disabled: true } : null;
}
