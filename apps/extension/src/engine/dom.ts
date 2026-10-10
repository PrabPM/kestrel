/** DOM primitives shared by discovery and the fill drivers. No extension APIs here — this runs in jsdom too. */

export const UI_ATTR = "data-kestrel-ui";
export const ID_ATTR = "data-kestrel-id";

export const sleep = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));

export async function waitFor<T>(fn: () => T | null | undefined | false, timeout = 1500, step = 50): Promise<T | null> {
  const end = Date.now() + timeout;
  for (;;) {
    const v = fn();
    if (v) return v;
    if (Date.now() >= end) return null;
    await sleep(step);
  }
}

/** Resolves once the DOM has been quiet for `quiet` ms (or `max` ms have passed). */
export function settle(doc: Document, quiet = 500, max = 4000): Promise<void> {
  const MO = (doc.defaultView as unknown as { MutationObserver?: typeof MutationObserver })?.MutationObserver;
  if (!MO) return sleep(quiet);
  return new Promise((resolve) => {
    let timer = setTimeout(finish, quiet);
    const hard = setTimeout(finish, max);
    const obs = new MO(() => { clearTimeout(timer); timer = setTimeout(finish, quiet); });
    function finish() { clearTimeout(timer); clearTimeout(hard); obs.disconnect(); resolve(); }
    obs.observe(doc.documentElement, { childList: true, subtree: true, attributes: true, characterData: true });
  });
}

/** querySelectorAll that also descends into open shadow roots (SmartRecruiters, Oracle, Phenom...). */
export function deepQueryAll<T extends Element = HTMLElement>(root: ParentNode, selector: string): T[] {
  const out: T[] = [];
  const visit = (node: ParentNode) => {
    node.querySelectorAll<T>(selector).forEach((el) => out.push(el));
    node.querySelectorAll<HTMLElement>("*").forEach((el) => {
      if (el.shadowRoot) visit(el.shadowRoot);
    });
  };
  visit(root);
  return out;
}

/** The root that `getElementById` should be asked for ids near `el` (document or shadow root). */
export function rootOf(el: Element): Document | ShadowRoot {
  return el.getRootNode() as Document | ShadowRoot;
}

export function byId(el: Element, id: string): HTMLElement | null {
  if (!id) return null;
  const root = rootOf(el);
  return (root.getElementById?.(id) as HTMLElement | null) ?? el.ownerDocument.getElementById(id);
}

export function text(el: Element | null | undefined): string {
  if (!el) return "";
  const raw = (el as HTMLElement).innerText ?? el.textContent ?? "";
  return raw.replace(/\s+/g, " ").trim();
}

export function isHidden(el: HTMLElement): boolean {
  if (el.closest("[hidden], [aria-hidden='true']") && el.getAttribute("type") !== "file") return true;
  const win = el.ownerDocument.defaultView;
  if (!win) return false;
  for (let n: HTMLElement | null = el; n && n !== el.ownerDocument.body; n = n.parentElement) {
    const cs = win.getComputedStyle(n);
    if (cs.display === "none" || cs.visibility === "hidden") return true;
  }
  return false;
}

export function inOwnUi(el: Element): boolean {
  // The panel lives in a shadow root, and closest() stops at its boundary: climb through the host.
  for (let n: Element | null = el; n; n = (n.getRootNode() as ShadowRoot).host ?? null) {
    if (n.closest(`[${UI_ATTR}]`)) return true;
  }
  return false;
}

let uidCounter = 0;
export function uid(el: Element): string {
  let id = el.getAttribute(ID_ATTR);
  if (!id) {
    id = `k${++uidCounter}`;
    el.setAttribute(ID_ATTR, id);
  }
  return id;
}

// ---- events ---------------------------------------------------------------

function view(el: Element): Window {
  return el.ownerDocument.defaultView as Window;
}

export function fire(el: Element, type: string, init: EventInit = {}): boolean {
  const Ev = (view(el) as unknown as { Event: typeof Event }).Event;
  return el.dispatchEvent(new Ev(type, { bubbles: true, cancelable: true, composed: true, ...init }));
}

const KEY_CODES: Record<string, number> = { Enter: 13, Tab: 9, Escape: 27, ArrowDown: 40, ArrowUp: 38, Backspace: 8, " ": 32 };

export function key(el: Element, type: "keydown" | "keyup" | "keypress", k: string): boolean {
  const w = view(el) as unknown as { KeyboardEvent: typeof KeyboardEvent };
  const code = KEY_CODES[k] ?? k.toUpperCase().charCodeAt(0);
  const ev = new w.KeyboardEvent(type, { key: k, code: k.length === 1 ? `Key${k.toUpperCase()}` : k, bubbles: true, cancelable: true, composed: true });
  // React and older widget kits still read the legacy fields.
  for (const prop of ["keyCode", "which"] as const) {
    try { Object.defineProperty(ev, prop, { get: () => code }); } catch { /* read-only in some engines */ }
  }
  return el.dispatchEvent(ev);
}

export function press(el: Element, k: string): void {
  key(el, "keydown", k);
  key(el, "keyup", k);
}

export function click(el: HTMLElement): void {
  const w = view(el) as unknown as { MouseEvent: typeof MouseEvent; PointerEvent?: typeof PointerEvent };
  const init = { bubbles: true, cancelable: true, composed: true, view: view(el), button: 0 };
  if (w.PointerEvent) el.dispatchEvent(new w.PointerEvent("pointerdown", init));
  el.dispatchEvent(new w.MouseEvent("mousedown", init));
  if (w.PointerEvent) el.dispatchEvent(new w.PointerEvent("pointerup", init));
  el.dispatchEvent(new w.MouseEvent("mouseup", init));
  el.click();
}

/**
 * Sets `.value` through the prototype setter. Frameworks that wrap the
 * instance property (React's value tracker) then see a real change on the
 * next `input` event instead of deduping it away.
 */
export function setNativeValue(el: HTMLInputElement | HTMLTextAreaElement | HTMLSelectElement, value: string): void {
  const w = view(el) as unknown as Record<string, { prototype: object }>;
  const ctor = el.tagName === "TEXTAREA" ? "HTMLTextAreaElement" : el.tagName === "SELECT" ? "HTMLSelectElement" : "HTMLInputElement";
  const desc = Object.getOwnPropertyDescriptor(w[ctor].prototype, "value");
  if (desc?.set) desc.set.call(el, value);
  else el.value = value;
}

export function focus(el: HTMLElement): void {
  try { el.focus({ preventScroll: true }); } catch { /* detached */ }
  if (el.ownerDocument.activeElement !== el) fire(el, "focusin");
}

export function blur(el: HTMLElement): void {
  const wasActive = el.ownerDocument.activeElement === el;
  try { el.blur(); } catch { /* detached */ }
  // A real blur() emits focusout itself; synthesize it only when the element never held focus.
  if (!wasActive) {
    fire(el, "blur", { bubbles: false });
    fire(el, "focusout");
  }
}

/** Replace the whole value the way a paste would: one input event, then change + blur. */
export function setText(el: HTMLInputElement | HTMLTextAreaElement, value: string): void {
  focus(el);
  setNativeValue(el, value);
  const w = view(el) as unknown as { InputEvent?: typeof InputEvent };
  if (w.InputEvent) el.dispatchEvent(new w.InputEvent("input", { bubbles: true, composed: true, data: value, inputType: "insertText" }));
  else fire(el, "input");
  fire(el, "change");
  blur(el);
}

/**
 * Types character by character with key events. Needed for widgets that
 * build their state from keydown (Workday date spinbuttons, masked inputs):
 * when the widget handles the key itself it calls preventDefault and we leave
 * the value alone; otherwise we append the character like the browser would.
 */
export function typeKeys(el: HTMLInputElement | HTMLTextAreaElement, value: string, opts: { clear?: boolean } = {}): void {
  focus(el);
  if (opts.clear !== false && el.value) {
    setNativeValue(el, "");
    fire(el, "input");
  }
  const w = view(el) as unknown as { InputEvent?: typeof InputEvent };
  for (const ch of value) {
    const proceed = key(el, "keydown", ch);
    if (proceed) {
      key(el, "keypress", ch);
      setNativeValue(el, el.value + ch);
      if (w.InputEvent) el.dispatchEvent(new w.InputEvent("input", { bubbles: true, composed: true, data: ch, inputType: "insertText" }));
      else fire(el, "input");
    }
    key(el, "keyup", ch);
  }
}

export function cssEscape(s: string): string {
  const g = globalThis as unknown as { CSS?: { escape?: (s: string) => string } };
  return g.CSS?.escape ? g.CSS.escape(s) : s.replace(/[^a-zA-Z0-9_-]/g, (c) => `\\${c}`);
}
