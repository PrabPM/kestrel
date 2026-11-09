import { waitFor } from "../engine/dom";

/**
 * Autopilot's own tab, and Chrome's window. Chrome does not draw a background tab (no animation frames, timers held
 * back), and Workday then stops halfway through a step: its body never draws (20 runs stopped as "The step did not
 * finish loading" on My Information with no field and no footer), or its Save and Continue stays switched off and a
 * press does nothing (all 9 stuck captures show it off at the press and at the stop; 8 Nov 2026). Bringing the tab
 * forward lets Chrome draw it. A window that is minimised or covered by another one is not drawn even then: those
 * runs' fronted waits all ran their full 3 s without the tab being drawn.
 */
export interface Front {
  /** Shows this tab (true) or gives the window back (false). Resolves true when the service worker did it. */
  ask: (on: boolean) => Promise<boolean>;
  /** Chrome is not drawing this page. */
  hidden: () => boolean;
  /**
   * Brings Chrome's window itself to the front (it takes the focus from the app in front of it). For a tab that came
   * forward and still was not drawn: its window is behind another app's window (9 Nov 2026: behind the Claude app).
   */
  raise?: () => Promise<boolean>;
}

/** The stop reason when the tab came forward and Chrome still did not draw it: only the candidate can change that. */
export const NOT_DRAWN = "Chrome was not drawing this tab even with it brought to the front (its window is minimised or covered by another window), and the form does not move on in a tab that is not drawn (Workday, SmartRecruiters). Keep the Chrome window on screen, not covered by another window, while Autopilot runs, then press Try again.";

/** Waited for, and whether the tab had to come forward for it and was then drawn. */
export interface Shown { ready: boolean; fronted: boolean; shown: boolean }

/** How long to give each wait: `here` where the tab is, `front` once it is in front (or when it was drawn already). */
export interface Waits { here: number; front: number }

/** Shows the tab, waits for Chrome to draw it (true), and says whether it did. */
async function show(f: Front): Promise<boolean | null> {
  if (!(await f.ask(true))) return null;
  if (await waitFor(() => !f.hidden(), 3000, 100)) return true;
  return f.raise && (await f.raise()) ? !!(await waitFor(() => !f.hidden(), 3000, 100)) : false;
}

/**
 * Runs `work` with the tab in front (once Chrome draws it, or after 3 s), then gives the window back. Where the tab cannot
 * come forward, `work` runs where it is.
 */
export async function inFront<T>(f: Front, work: () => Promise<T>): Promise<T> {
  if (!(await f.ask(true))) return work();
  try {
    if (!(await waitFor(() => !f.hidden(), 3000, 100)) && f.raise && (await f.raise())) await waitFor(() => !f.hidden(), 3000, 100);
    return await work();
  } finally {
    await f.ask(false);
  }
}

/**
 * Waits for `ready` where the tab is; if it has not come and Chrome is not drawing the tab, brings the tab forward,
 * waits there (then lets `after` run, still in front: the rest of the step drawing), and gives the window back.
 */
export async function untilDrawn(ready: () => boolean, f: Front, t: Waits, after?: () => Promise<void>): Promise<Shown> {
  if (await waitFor(ready, t.here, 300)) return { ready: true, fronted: false, shown: !f.hidden() };
  if (!f.hidden()) return { ready: !!(await waitFor(ready, t.front, 300)), fronted: false, shown: true };
  const shown = await show(f);
  if (shown === null) return { ready: !!(await waitFor(ready, t.front, 300)), fronted: false, shown: false };
  try {
    const ok = !!(await waitFor(ready, t.front, 300));
    if (ok) await after?.();
    return { ready: ok, fronted: true, shown };
  } finally {
    await f.ask(false);
  }
}

/** The page around a Next / Save and Continue press, as the content script reads it. */
export interface PressPage {
  /** The form's advance button now (findAdvanceButton). */
  button: () => { el: HTMLElement; kind: "next" | "submit" } | null;
  /** The button is switched off (disabled, or aria-disabled). */
  off: (el: HTMLElement) => boolean;
  /** The wizard step's name, when the form has one. */
  step: () => string | null;
  /** The page's text, for forms without step names. */
  page: () => string;
  /** What the form says is wrong, as one line ("" for nothing). */
  errors: () => string;
  confirmed: () => boolean;
  click: (el: HTMLElement) => void;
  /** Workday: its footer button is switched off while it works, and its steps finish only in a drawn tab. */
  workday: boolean;
  /** Called just before each press (the stuck-run capture's look at the page). */
  onPress?: (el: HTMLElement) => void;
}

export interface Pressed {
  /** The page answered: a new step, the confirmation, or a new error message. */
  answered: boolean;
  presses: number;
  /** Never pressed: Workday kept the button switched off. */
  off: boolean;
  fronted: boolean;
  /** Once in front, whether Chrome drew the tab (null: it was not brought forward). */
  shown: boolean | null;
}

export const PRESS_WAITS = { off: 6000, offFront: 20_000, move: 15_000 };

/**
 * Presses Next / Save and Continue and waits for the page's answer.
 *
 * On Workday:
 *  - a switched-off button is waited for (a press on it does nothing), with the tab in front if Chrome is not drawing it;
 *  - a press that changes nothing in a tab Chrome is not drawing is looked at again with the tab in front, and the
 *    button pressed once more if it is there to press: the old wait only watched (8 Nov 2026).
 *
 * Everywhere: an error message already on screen before the press is not the press's answer. After a refused press
 * Workday's "Errors Found" stays up until the next press is judged, and the repair's second press was read as
 * refused 9 ms after it was made (Belron, Q2, Nabancard, 8 Nov 2026).
 */
export async function pressNext(p: PressPage, f: Front, t = PRESS_WAITS): Promise<Pressed> {
  const before = p.step() ?? p.page();
  const errorsBefore = p.errors();
  // (A Workday tab brought forward can draw its step again from nothing: no step name meanwhile is not a new step.)
  const moved = (front: boolean) => { const s = p.step(); return front && p.workday ? !!s && s !== before : (s ?? p.page()) !== before; };
  const answered = (front: boolean) => { if (moved(front) || p.confirmed()) return true; const e = p.errors(); return !!e && e !== errorsBefore; };
  const next = () => { const b = p.button(); return b && b.kind === "next" ? b : null; };
  const on = () => { const b = next(); return !!b && !p.off(b.el); };
  const out: Pressed = { answered: false, presses: 0, off: false, fronted: false, shown: null };
  const bringForward = async () => {
    const shown = await show(f);
    if (shown === null) return false;
    out.fronted = true;
    out.shown = shown;
    return true;
  };
  const press = async () => {
    const b = next();
    if (!b) return;
    p.onPress?.(b.el);
    p.click(b.el);
    out.presses++;
    out.answered = !!(await waitFor(() => answered(out.fronted), t.move, 300));
  };
  try {
    if (p.workday && !on()) {
      let ok = !!(await waitFor(on, t.off, 300));
      if (!ok && f.hidden()) await bringForward();
      if (!ok) ok = !!(await waitFor(on, t.offFront, 300));
      if (!ok) { out.off = true; return out; }
    }
    await press();
    // Not Workday's alone: any form may wait for a drawn page before it moves on.
    if (!out.answered && !out.fronted && f.hidden() && (await bringForward())) {
      out.answered = !!(await waitFor(() => answered(true), t.move, 300));
    }
    // In front, still on the same step, and the button there to press: the earlier press did not take.
    if (!out.answered && out.fronted && out.presses < 2 && !moved(true) && (await waitFor(on, 3000, 300))) await press();
    return out;
  } finally {
    if (out.fronted) await f.ask(false);
  }
}
