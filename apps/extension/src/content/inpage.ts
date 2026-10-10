/**
 * Page-world helper (manifest "world": "MAIN"). Content scripts cannot see a
 * framework's handlers; this script can. It is a last resort for controls that
 * ignore DOM events — it holds no data and has no access to extension APIs.
 */
(() => {
  const w = window as unknown as { __kestrelInpage?: boolean };
  if (w.__kestrelInpage) return;
  w.__kestrelInpage = true;

  type Props = { onChange?: (e: unknown) => void; onBlur?: (e: unknown) => void; onKeyDown?: (e: unknown) => void; onInput?: (e: unknown) => void };

  const find = (uid: string): HTMLElement | null => {
    const sel = `[data-kestrel-id="${uid.replace(/"/g, "")}"]`;
    const visit = (root: ParentNode): HTMLElement | null => {
      const hit = root.querySelector<HTMLElement>(sel);
      if (hit) return hit;
      for (const el of Array.from(root.querySelectorAll<HTMLElement>("*"))) {
        if (el.shadowRoot) { const inner = visit(el.shadowRoot); if (inner) return inner; }
      }
      return null;
    };
    return visit(document);
  };

  const props = (el: HTMLElement): Props | null => {
    for (const k in el) if (k.startsWith("__reactProps")) return (el as unknown as Record<string, Props>)[k];
    return null;
  };

  document.addEventListener("kestrel:req", (ev) => {
    let ok = false;
    let id = "";
    try {
      const req = JSON.parse((ev as CustomEvent<string>).detail) as { id: string; op: "set" | "key" | "files"; uid: string; value?: string; key?: string };
      id = req.id;
      const el = find(req.uid) as HTMLInputElement | null;
      const p = el && props(el);
      if (el && p) {
        const synthetic = { target: el, currentTarget: el, preventDefault() {}, stopPropagation() {}, persist() {}, nativeEvent: {} };
        if (req.op === "set" && (p.onChange || p.onInput)) {
          const proto = el.tagName === "TEXTAREA" ? HTMLTextAreaElement.prototype : HTMLInputElement.prototype;
          Object.getOwnPropertyDescriptor(proto, "value")?.set?.call(el, req.value ?? "");
          (p.onChange ?? p.onInput)!(synthetic);
          p.onBlur?.(synthetic);
          ok = true;
        } else if (req.op === "key" && p.onKeyDown) {
          p.onKeyDown({ ...synthetic, key: req.key, target: { value: req.value ?? el.value } });
          ok = true;
        } else if (req.op === "files" && p.onChange) {
          p.onChange(synthetic);
          ok = true;
        }
      }
    } catch { /* malformed request: answer false */ }
    document.dispatchEvent(new CustomEvent("kestrel:res", { detail: JSON.stringify({ id, ok }) }));
  });
})();
