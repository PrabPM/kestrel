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

const res = await fetch(`${app}/api/dev/seed`, {
  method: "POST", headers: { "content-type": "application/json" },
  // The password is only sent when the account is first created by this script.
  body: JSON.stringify({ email: doc.email, password: fresh ? creds.password : undefined, profile: doc.profile, families: doc.families, answers, resume }),
});
const out = await res.json();
if (!res.ok && /password/.test(out.error || "")) {
  // Account does not exist yet but a credentials file does (fresh database): create it with the stored password.
  const retry = await fetch(`${app}/api/dev/seed`, { method: "POST", headers: { "content-type": "application/json" }, body: JSON.stringify({ email: doc.email, password: creds.password, profile: doc.profile, families: doc.families, answers, resume }) });
  console.log(retry.status, JSON.stringify(await retry.json()));
} else {
  console.log(res.status, JSON.stringify(out));
}
console.log(`Sign-in details are in ${credPath}`);
