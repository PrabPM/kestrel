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

  type Item = { text?: unknown; value?: unknown };
  type SelectProps = { items?: Item[]; onChange?: (v: unknown) => void; onSelect?: (v: unknown) => void; selectedValues?: unknown[] };
  /** The nearest component above the control that holds the select's rows and a way to choose one (BambooHR's Fabric select). */
  const selectOf = (el: HTMLElement): SelectProps | null => {
    const key = Object.keys(el).find((k) => k.startsWith("__reactFiber"));
    let fiber = key ? (el as unknown as Record<string, { memoizedProps?: SelectProps; return?: unknown }>)[key] : undefined;
    for (let i = 0; i < 40 && fiber; i++) {
      const p = fiber.memoizedProps;
      if (p && Array.isArray(p.items) && p.items.length && p.items.every((x) => x && typeof x.text === "string") && (typeof p.onChange === "function" || typeof p.onSelect === "function")) return p;
      fiber = fiber.return as typeof fiber;
    }
    return null;
  };

  document.addEventListener("kestrel:req", (ev) => {
    let ok = false;
    let id = "";
    let data: unknown;
    try {
      const req = JSON.parse((ev as CustomEvent<string>).detail) as { id: string; op: "set" | "key" | "files" | "items" | "pick"; uid: string; value?: string; key?: string };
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
      if (el && (req.op === "items" || req.op === "pick")) {
        const s = selectOf(el);
        if (s?.items) {
          if (req.op === "items") { data = s.items.slice(0, 400).map((x) => String(x.text)); ok = true; }
          else {
            const item = s.items.find((x) => String(x.text) === req.value);
            if (item) {
              if (Array.isArray(s.selectedValues) && s.onChange) s.onChange([item.value]);
              else if (s.onSelect) s.onSelect(item.value);
              else s.onChange!(item.value);
              ok = true;
            }
          }
        }
      }
    } catch { /* malformed request: answer false */ }
    document.dispatchEvent(new CustomEvent("kestrel:res", { detail: JSON.stringify({ id, ok, data }) }));
  });
})();
