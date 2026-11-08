// Save an account's current profile and saved answers back into its seed folder, so a fresh clone starts where the
// last job search left off. The reverse of seed.mjs, through the running dev server:
//   npm run export -w @kestrel/web -- seed/owner
// Rewrites <folder>/profile.json (profile and role families; every other key kept) and <folder>/answers.json.
// No password is in either: the app's sign-in stays in credentials.local.json, employer-site passwords in the extension.
import { readFileSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2] || "seed/owner";
const app = process.env.KESTREL_APP || "http://localhost:3000";
const path = join(dir, "profile.json");
const doc = JSON.parse(readFileSync(path, "utf8"));

const res = await fetch(`${app}/api/dev/export`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: doc.email }) });
const out = await res.json().catch(() => ({}));
if (!res.ok || !out.profile) {
  console.error(`Export failed: ${out.error || res.status}. Is Kestrel running (npm run dev)?`);
  process.exit(1);
}
// Answers move to answers.json, where seed.mjs reads them; the profile file keeps its notes.
const { answers: _inline, ...rest } = doc;
writeFileSync(path, JSON.stringify({ ...rest, families: out.families, profile: out.profile }, null, 2) + "\n");
writeFileSync(join(dir, "answers.json"), JSON.stringify(out.answers, null, 2) + "\n");
console.log(`Saved the profile and ${out.answers.length} answers to ${dir}.`);
