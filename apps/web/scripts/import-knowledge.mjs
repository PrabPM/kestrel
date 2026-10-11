// Copies a Markdown document into a seed folder's knowledge/ as one of the candidate's own documents,
// leaving out the sections that only help a reader find their way around it (finders, cheat sheets,
// change notes). Nothing else is touched: no fact is reworded, and the sections that list unsettled
// facts ("Facts to reconcile", "Your facts needed") are kept, because the drafter reads them as limits.
//
//   node scripts/import-knowledge.mjs <source.md> <out.md> --title "Paytm story bank" --kind work \
//        --drop "Story finder" --drop "Start here/How to use this book"
//
// A --drop names a heading, or parent/child to drop one section under another. Matching is on the heading text.
import { mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname } from "node:path";

const [src, out, ...rest] = process.argv.slice(2);
const opt = { drop: [] };
for (let i = 0; i < rest.length; i += 2) {
  const k = rest[i].replace(/^--/, "");
  if (k === "drop") opt.drop.push(rest[i + 1]); else opt[k] = rest[i + 1];
}
if (!src || !out || !opt.title) { console.error("usage: import-knowledge.mjs <source.md> <out.md> --title <t> [--kind work|project|writing|other] [--drop <heading>]..."); process.exit(1); }

const norm = (s) => s.toLowerCase().replace(/[^a-z0-9]+/g, " ").trim();
const drops = opt.drop.map((d) => d.split("/").map(norm));
const lines = readFileSync(src, "utf8").replace(/\r/g, "").split("\n");
const trail = [];
const kept = [];
let skipping = 0; // heading level being skipped, 0 = none
let fenced = false;
const dropped = new Set();
for (const line of lines) {
  if (/^```/.test(line)) fenced = !fenced;
  const h = fenced ? null : /^(#{1,6})\s+(.*)$/.exec(line);
  if (h) {
    const level = h[1].length;
    if (skipping && level <= skipping) skipping = 0;
    trail.length = level - 1;
    trail[level - 1] = norm(h[2]);
    const path = trail.filter(Boolean);
    const hit = drops.find((d) => d.length === 1 ? path[path.length - 1] === d[0] : path[path.length - 1] === d[1] && path.slice(0, -1).includes(d[0]));
    if (!skipping && hit) { skipping = level; dropped.add(hit.join("/")); }
  }
  if (!skipping) kept.push(line);
}
const missing = drops.map((d) => d.join("/")).filter((d) => !dropped.has(d));
if (missing.length) { console.error(`No such section: ${missing.join(", ")}`); process.exit(1); }
const body = kept.join("\n").replace(/\n{3,}/g, "\n\n").trim();
mkdirSync(dirname(out), { recursive: true });
writeFileSync(out, `title: ${opt.title}\nkind: ${opt.kind || "other"}\nsource: ${opt.source || src.split("/").pop()} (navigation sections left out, nothing reworded)\n\n${body}\n`);
const words = (s) => s.split(/\s+/).filter(Boolean).length;
console.log(`${out}: ${words(body)} words kept of ${words(lines.join("\n"))}, ${dropped.size} sections left out`);
