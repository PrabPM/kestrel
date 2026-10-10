// Dev tool: reduce a saved application page to a small structural fixture.
//   npx tsx scripts/make-fixture.ts <in.html> <out.html> <source-url> [form selector]
// Keeps only the application form's markup (no job description, scripts, styles or
// hidden payloads) and caps long option lists, so fixtures stay reviewable.
import { readFileSync, writeFileSync } from "node:fs";
import { JSDOM } from "jsdom";

const [inFile, outFile, source, sel] = process.argv.slice(2);
const dom = new JSDOM(readFileSync(inFile, "utf8"));
const doc = dom.window.document;
const form = (sel && doc.querySelector(sel)) || doc.querySelector("form") || doc.body;

form.querySelectorAll("script, style, svg, noscript, link, img, iframe, template").forEach((n) => n.remove());
form.querySelectorAll("input[type=hidden]").forEach((n) => n.remove());
form.querySelectorAll("select").forEach((s) => Array.from(s.options).slice(25).forEach((o) => o.remove()));
form.querySelectorAll("[data-live-value]").forEach((n) => n.removeAttribute("data-live-value"));
form.querySelectorAll("*").forEach((n) => { n.removeAttribute("style"); n.removeAttribute("pattern"); });
for (const group of new Set(Array.from(form.querySelectorAll("input[type=checkbox][name]")).map((c) => c.getAttribute("name")))) {
  // Cap very long checkbox lists (language pickers etc.) at 8 entries.
  Array.from(form.querySelectorAll(`input[type=checkbox][name="${group}"]`)).slice(8).forEach((c) => (c.closest("li") ?? c.closest("label") ?? c).remove());
}

const title = (doc.title || "").replace(/-->/g, "");
const html = `<!doctype html>
<!-- Structural fixture. Source: ${source} · captured ${new Date().toISOString().slice(0, 10)} · form markup only. -->
<html><head><meta charset="utf-8"><title>${title}</title></head>
<body>
${form.outerHTML.replace(/\n\s*\n/g, "\n")}
</body></html>
`;
writeFileSync(outFile, html);
console.log(outFile.split("/").pop(), html.length, "bytes");
