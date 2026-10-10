// Dev tool: print what the engine would do with a saved HTML page, using the fictional test profile.
//   npx tsx scripts/plan.ts path/to/page.html [url] [--write]
// Without --write nothing is touched (a dry run); with it the fields are filled in jsdom and read back.
import { readFileSync } from "node:fs";
import { JSDOM } from "jsdom";
import { detectGate, runAutofill } from "../src/engine";
import { answers, profile } from "../test/profile";

const args = process.argv.slice(2).filter((a) => !a.startsWith("--"));
const [file, url = "https://example.com/"] = args;
const write = process.argv.includes("--write");
const doc = new JSDOM(readFileSync(file, "utf8"), { url, pretendToBeVisual: true }).window.document;
const r = await runAutofill({ doc, profile, answers, write });
console.log(`${r.ats.name} (${r.ats.tier})${r.step ? ` · step: ${r.step}` : ""} · gate: ${detectGate(doc, r.ats.id)?.kind ?? "none"}`);
for (const i of r.items) {
  const shown = i.value ?? i.suggestion ?? i.reason ?? "";
  console.log(`${i.status.padEnd(10)} ${i.key.padEnd(18)} ${i.kind.padEnd(14)} ${i.required ? "*" : " "} ${JSON.stringify(i.label.slice(0, 70))}${i.section ? ` {${i.section}}` : ""}${shown ? `  → ${String(shown).replace(/\s+/g, " ").slice(0, 60)}` : ""}`);
}
const s = r.stats;
console.log(`\n${s.total} items · ${s.filled + s.kept} filled/kept · ${s.suggested} suggested · ${s.needsYou} need you · ${s.unanswered} unanswered · ${s.failed} failed`);
