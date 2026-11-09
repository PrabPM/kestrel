/**
 * Where an Autopilot page's Chrome window is, against the screen it belongs on. Chrome does not draw a window that is off
 * the screen, in front or not, and Workday and SmartRecruiters forms do not move on in a page that is not drawn. A Chrome
 * window opened for Claude in Chrome sat just below the screen's bottom edge (top 956, on a screen whose work area ends at
 * 956): every SmartRecruiters tab in it stopped at Next (Sportradar, Versant, 9 Nov 2026).
 */
export interface Place {
  /** The window: window.screenX / screenY / outerWidth / outerHeight. */
  x: number; y: number; w: number; h: number;
  /** The screen's work area: screen.availLeft / availTop / availWidth / availHeight. */
  sx: number; sy: number; sw: number; sh: number;
}

/** The page's window and screen, as the page sees them. */
export function placeOf(win: Window): Place {
  const s = win.screen as Screen & { availLeft?: number; availTop?: number };
  return { x: win.screenX, y: win.screenY, w: win.outerWidth, h: win.outerHeight, sx: s.availLeft ?? 0, sy: s.availTop ?? 0, sw: s.availWidth, sh: s.availHeight };
}

/**
 * Bounds that put the window back on its screen when less than half of it is there, fitted to the work area; null when
 * it is on screen already, or when the numbers are not a real window (a page that could not say).
 */
export function backOnScreen(p: Place): { left: number; top: number; width: number; height: number } | null {
  const real = [p.x, p.y, p.w, p.h, p.sx, p.sy, p.sw, p.sh].every(Number.isFinite) && p.w > 0 && p.h > 0 && p.sw > 0 && p.sh > 0;
  if (!real) return null;
  const across = Math.max(0, Math.min(p.x + p.w, p.sx + p.sw) - Math.max(p.x, p.sx));
  const down = Math.max(0, Math.min(p.y + p.h, p.sy + p.sh) - Math.max(p.y, p.sy));
  if (across * down >= (p.w * p.h) / 2) return null;
  return { left: p.sx, top: p.sy, width: Math.min(p.w, p.sw), height: Math.min(p.h, p.sh) };
}
