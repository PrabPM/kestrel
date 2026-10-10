// Dev tool: print what the engine discovers in a saved HTML page.
//   npx tsx scripts/inspect.ts path/to/page.html [url]
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { classifyField, classifySectionField } from "@kestrel/shared";
import { discoverFields } from "../src/engine/discover";

const [file, url = "https://example.com/"] = process.argv.slice(2);
const dom = new JSDOM(readFileSync(file, "utf8"), { url });
const fields = discoverFields(dom.window.document);
for (const f of fields) {
  const c = (f.section && classifySectionField(f.section.kind, f.label)) || classifyField({ label: f.label, name: f.name, id: f.id, autocomplete: f.autocomplete, type: f.inputType }).key;
  const opts = f.options.length ? ` [${f.options.slice(0, 4).join(" | ")}${f.options.length > 4 ? ` …+${f.options.length - 4}` : ""}]` : "";
  console.log(`${f.kind.padEnd(14)} ${String(c).padEnd(18)} ${f.required ? "*" : " "} ${JSON.stringify(f.label.slice(0, 80))}${f.section ? ` {${f.section.kind}#${f.section.index}}` : ""}  name=${f.name.slice(0, 40)}${opts}`);
}
console.log(`\n${fields.length} fields`);
