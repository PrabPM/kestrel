// Draft answers to a few questions for one seed folder, against the model the environment names, and
// show what was sent. Nothing is saved and no account is involved.
//
//   npm run drafts -w @kestrel/web -- seed/owner "Tell us about a time you disagreed with a decision."
//   npm run drafts -w @kestrel/web -- seed/owner --job "Senior Product Manager, Payments at Initech" "Why this role?" "..."
//   npm run drafts -w @kestrel/web -- seed/owner --prompt "..."        (print what would be sent; call nothing)
//
// The model comes from apps/web/.env.local (OPENROUTER_API_KEY, or KESTREL_LLM and friends). The folder's
// passages are sent to that service, so run it on your own folder with your own key.
import { existsSync, readFileSync, readdirSync } from "node:fs";
import { join } from "node:path";
import { ProfileSchema, type DraftQuestion } from "@kestrel/shared";
import { answeredBy, claudeModel, gateway, modelChain, type Backend } from "../src/lib/llm/index";
import { cautions, guards, passages, type Doc } from "../src/lib/llm/knowledge";
import { draftAnswers, draftPrompt } from "../src/lib/llm/tasks";

try { process.loadEnvFile(".env.local"); } catch { /* no file: the environment is all there is */ }

const args = process.argv.slice(2);
const flag = (name: string) => { const i = args.indexOf(`--${name}`); return i < 0 ? undefined : args.splice(i, 2)[1]; };
const always = args.includes("--always") ? !!args.splice(args.indexOf("--always"), 1) : false;
const promptOnly = args.includes("--prompt") ? !!args.splice(args.indexOf("--prompt"), 1) : false;
const jobText = flag("job") ?? "";
const [dir, ...labels] = args;
if (!dir || !labels.length) { console.error('usage: drafts <seed folder> [--job "Title at Company"] [--prompt] "question" ["question" ...]'); process.exit(1); }

const doc = JSON.parse(readFileSync(join(dir, "profile.json"), "utf8"));
const profile = ProfileSchema.parse(doc.profile);
const knowledge = join(dir, "knowledge");
const documents: Doc[] = !existsSync(knowledge) ? [] : readdirSync(knowledge).filter((f) => /\.(md|markdown|txt)$/i.test(f)).sort().map((f, i) => {
  const raw = readFileSync(join(knowledge, f), "utf8");
  const head = /^((?:(?:title|kind|source)\s*:.*\n)+)\n?/i.exec(raw);
  const meta = Object.fromEntries((head?.[1] ?? "").split("\n").filter(Boolean).map((l) => [l.slice(0, l.indexOf(":")).trim().toLowerCase(), l.slice(l.indexOf(":") + 1).trim()]));
  return { id: `d${i}`, title: meta.title || f, kind: (meta.kind as Doc["kind"]) || "other", text: head ? raw.slice(head[0].length) : raw };
});
const answersPath = join(dir, "answers.json");
const samples = [...(doc.answers ?? []), ...(existsSync(answersPath) ? JSON.parse(readFileSync(answersPath, "utf8")) : [])].filter((a) => a.question && a.answer);
const [title, company] = jobText.split(/\s+at\s+/i);
const job = { title: title || undefined, company: company || undefined };
const questions: DraftQuestion[] = labels.map((label, i) => ({ id: `q${i + 1}`, label, kind: "text" }));

for (const d of documents) console.log(`${d.title} (${d.kind}): ${passages(d).length} passages, ${cautions(d)} cautions, ${guards(d).length} unsettled facts held back`);
const sent = draftPrompt(questions, profile, job, { documents, samples });
console.log(`\n${sent.passages} passages chosen, ${sent.user.split(/\s+/).length} words to send${sent.held.length ? `, ${sent.held.length} disputed figures held back` : ""}`);
if (promptOnly) { console.log(`\n${sent.user}`); process.exit(0); }

// Claude when it is asked for (or the only key present); otherwise a gateway.
const g = gateway();
const claude = !!process.env.ANTHROPIC_API_KEY && ((process.env.KESTREL_LLM || "").toLowerCase() === "anthropic" || !g);
if (!claude && !g) { console.error("\nNo model is configured. Put ANTHROPIC_API_KEY=… (with KESTREL_LLM=anthropic) or OPENROUTER_API_KEY=… in apps/web/.env.local, or set KESTREL_LLM, KESTREL_LLM_BASE_URL and KESTREL_LLM_API_KEY."); process.exit(1); }
const backend: Backend = claude ? { provider: "anthropic" } : { provider: "gateway", gateway: g! };
console.log(claude ? `Claude API: ${claudeModel()}\n` : `${g!.name}: ${(await modelChain(g!)).map((m) => m.id).join(" → ") || "no models listed"}\n`);
const started = Date.now();
const drafts = await draftAnswers(questions, profile, job, { documents, samples, backend, always });
for (const q of questions) {
  const d = drafts.find((x) => x.id === q.id);
  console.log(`Q: ${q.label}\n${d?.grounded ? d.answer : `— no draft: ${d?.note ?? "nothing came back"}`}\n`);
}
console.log(`answered by ${answeredBy() || "the built-in drafter (no model answered)"} in ${((Date.now() - started) / 1000).toFixed(1)}s`);
