// Dev tool: reduce a saved application page to a small structural fixture.
//   npx tsx scripts/make-fixture.ts <in.html> <out.html> <source-url> [form selector] [--gate]
// Keeps only the application form's markup (no job description, scripts, styles or
// hidden payloads) and caps long option lists, so fixtures stay reviewable.
// --gate is for sign-in / consent / bot-check pages: it also keeps what marks them as such
// (hidden inputs, iframe addresses, the <body> attributes) and drops long text.
import { readFileSync, writeFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const gate = process.argv.includes("--gate");
const [inFile, outFile, source, sel] = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const dom = new JSDOM(readFileSync(inFile, "utf8"));
const doc = dom.window.document;
const form = (sel && doc.querySelector(sel)) || doc.querySelector("form") || doc.body;

form.querySelectorAll(`script, style, svg, noscript, link, img, template${gate ? "" : ", iframe"}`).forEach((n) => n.remove());
if (gate) {
  form.querySelectorAll("iframe").forEach((f) => { f.setAttribute("src", (f.getAttribute("src") || "").split("?")[0]); f.innerHTML = ""; });
  // Tokens and session ids have no place in a fixture.
  form.querySelectorAll("input[type=hidden]").forEach((n) => { if ((n.getAttribute("value") || "").length > 24 || /key|token|secret|session|nonce|state/i.test(`${n.getAttribute("name")} ${n.id}`)) n.setAttribute("value", ""); });
  form.querySelectorAll("a[href]").forEach((a) => a.setAttribute("href", "#"));
  form.querySelectorAll("p, li, dd, td").forEach((n) => { if (!n.querySelector("input, select, textarea, button, a") && (n.textContent || "").length > 240) n.textContent = (n.textContent || "").slice(0, 120) + "…"; });
} else {
  form.querySelectorAll("input[type=hidden]").forEach((n) => n.remove());
}
// Long lists are cut to 25 rows, keeping the rows the fictional test profile answers with.
form.querySelectorAll("select").forEach((s) => Array.from(s.options).slice(25).forEach((o) => { if (!/^(united states|usa|california)\b/i.test((o.textContent || "").trim())) o.remove(); }));
form.querySelectorAll("[data-live-value]").forEach((n) => n.removeAttribute("data-live-value"));
form.querySelectorAll("*").forEach((n) => { n.removeAttribute("style"); n.removeAttribute("pattern"); });
// Query strings on a form's action carry session tokens; inline handlers are noise.
[form, ...Array.from(form.querySelectorAll("[action]"))].forEach((n) => { if (n.hasAttribute("action")) n.setAttribute("action", (n.getAttribute("action") || "").split(/[?;]/)[0]); });
form.querySelectorAll("*").forEach((n) => Array.from(n.attributes).filter((a) => /^on[a-z]+$/.test(a.name)).forEach((a) => n.removeAttribute(a.name)));
for (const group of new Set(Array.from(form.querySelectorAll("input[type=checkbox][name]")).map((c) => c.getAttribute("name")))) {
  // Cap very long checkbox lists (language pickers etc.) at 8 entries.
  Array.from(form.querySelectorAll(`input[type=checkbox][name="${group}"]`)).slice(8).forEach((c) => (c.closest("li") ?? c.closest("label") ?? c).remove());
}

const title = (doc.title || "").replace(/-->/g, "");
const html = `<!doctype html>
<!-- Structural fixture. Source: ${source} · captured ${new Date().toISOString().slice(0, 10)} · form markup only. -->
<html><head><meta charset="utf-8"><title>${title}</title>${Array.from(doc.querySelectorAll("meta[property='og:site_name']")).map((m) => m.outerHTML).join("")}</head>
<body${gate ? Array.from(doc.body.attributes).filter((a) => /^(class|id|data-route|ng-app)$/.test(a.name)).map((a) => ` ${a.name}="${a.value.replace(/"/g, "&quot;")}"`).join("") : ""}>
${(form === doc.body ? form.innerHTML : form.outerHTML).replace(/\n\s*\n/g, "\n")}
</body></html>
`;
writeFileSync(outFile, html);
console.log(outFile.split("/").pop(), html.length, "bytes");
