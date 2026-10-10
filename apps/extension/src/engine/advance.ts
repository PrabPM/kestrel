import { inOwnUi, isHidden, text } from "./dom";

/**
 * Finds the control that moves an application forward: "Save and Continue" on a
 * wizard, or the final Submit. Used only by Autopilot.
 *
 * Job pages often carry a second button labelled "Apply" in the header that merely
 * scrolls to the form, so labels are ranked and, among equals, the last one in the
 * document wins — the real submit sits at the bottom of the form.
 */
export interface Advance { el: HTMLElement; kind: "next" | "submit" }

const label = (b: HTMLElement) => ((b as HTMLInputElement).value || text(b) || b.getAttribute("aria-label") || "").trim();

export function findAdvanceButton(doc: Document): Advance | null {
  const wd = doc.querySelector<HTMLElement>("[data-automation-id='pageFooterNextButton'], [data-automation-id='bottom-navigation-next-button']");
  if (wd && !isHidden(wd)) return { el: wd, kind: /submit/i.test(text(wd)) ? "submit" : "next" };

  const buttons = Array.from(doc.querySelectorAll<HTMLElement>("button, input[type='submit'], [role='button']"))
    .filter((b) => !inOwnUi(b) && !isHidden(b) && !(b as HTMLButtonElement).disabled);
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
  return next ? { el: next, kind: "next" } : null;
}
