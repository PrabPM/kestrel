// Create or update one account from a profile file, through the running dev server.
//   npm run seed -w @kestrel/web -- seed/owner            (folder with profile.json and, optionally, a resume)
//
// The folder holds personal data. On first run a password is generated and written
// to <folder>/credentials.local.json (git-ignored); it is never printed.
import { randomBytes } from "node:crypto";
import { existsSync, readFileSync, readdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";

const dir = process.argv[2] || "seed/owner";
const app = process.env.KESTREL_APP || "http://localhost:3000";
const doc = JSON.parse(readFileSync(join(dir, "profile.json"), "utf8"));

const credPath = join(dir, "credentials.local.json");
let creds = existsSync(credPath) ? JSON.parse(readFileSync(credPath, "utf8")) : null;
const fresh = !creds;
if (!creds) {
  creds = { email: doc.email, password: randomBytes(18).toString("base64url") };
  writeFileSync(credPath, JSON.stringify(creds, null, 2) + "\n", { mode: 0o600 });
}

const MIME = { pdf: "application/pdf", docx: "application/vnd.openxmlformats-officedocument.wordprocessingml.document", txt: "text/plain" };
const resumeFile = readdirSync(dir).find((f) => /resume|cv/i.test(f) && /\.(pdf|docx|txt)$/i.test(f));
const resume = resumeFile ? { filename: resumeFile, mime: MIME[resumeFile.split(".").pop().toLowerCase()], base64: readFileSync(join(dir, resumeFile)).toString("base64") } : undefined;

const answersPath = join(dir, "answers.json");
const answers = [...(doc.answers ?? []), ...(existsSync(answersPath) ? JSON.parse(readFileSync(answersPath, "utf8")) : [])];

// The candidate's own record: every .md or .txt under <folder>/knowledge. Two optional first lines say what
// it is ("title: Paytm story bank", "kind: work" — work | project | writing | other).
const knowledgeDir = join(dir, "knowledge");
const documents = !existsSync(knowledgeDir) ? [] : readdirSync(knowledgeDir).filter((f) => /\.(md|markdown|txt)$/i.test(f)).sort().map((f) => {
  const raw = readFileSync(join(knowledgeDir, f), "utf8");
  const head = /^((?:(?:title|kind|source)\s*:.*\n)+)\n?/i.exec(raw);
  const meta = Object.fromEntries((head?.[1] ?? "").split("\n").filter(Boolean).map((l) => { const i = l.indexOf(":"); return [l.slice(0, i).trim().toLowerCase(), l.slice(i + 1).trim()]; }));
  return { title: meta.title || f.replace(/\.[^.]+$/, "").replace(/[-_]+/g, " "), kind: meta.kind, text: head ? raw.slice(head[0].length) : raw };
});

const res = await fetch(`${app}/api/dev/seed`, {
  method: "POST", headers: { "content-type": "application/json" },
  // The password is only sent when the account is first created by this script.
  body: JSON.stringify({ email: doc.email, password: fresh ? creds.password : undefined, profile: doc.profile, families: doc.families, plan: doc.plan, answers, resume, documents }),
});
const out = await res.json();
if (!res.ok && /password/.test(out.error || "")) {
  // Account does not exist yet but a credentials file does (fresh database): create it with the stored password.
  const retry = await fetch(`${app}/api/dev/seed`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: doc.email, password: creds.password, profile: doc.profile, families: doc.families, plan: doc.plan, answers, resume, documents }) });
  console.log(retry.status, JSON.stringify(await retry.json()));
} else {
  console.log(res.status, JSON.stringify(out));
}
console.log(`Sign-in details are in ${credPath}`);
