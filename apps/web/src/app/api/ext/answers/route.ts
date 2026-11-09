import { sql } from "drizzle-orm";
import { SENSITIVE_KEYS, classifyField, normalizeQuestion, ownerOnly, type SaveAnswersRequest } from "@kestrel/shared";
import { getDb, schema } from "@/lib/db";
import { ext } from "@/lib/ext";

/** Labels that say nothing without the question above them: an answer saved under one would be offered for any other. */
const GENERIC = /^(select from the options below\.?|please specify\.?|please explain\.?|if other,? please specify\.?|type|number|yes|no|other|link \d+|answer|response|comments?)$/i;
/** An answer that holds for one posting only: its place, its office, its days in the office, its travel. */
const POSTING_BOUND = /\b(relocat\w*|office|on-?site|in[- ]person|hybrid|commut\w*|days (a|per) week|travel\w*|based in|located in|this (role|position|location)|the (role|position) is)\b/i;

/**
 * Remembers what the candidate submitted, keyed by the question with the employer's name factored out. What the agent
 * wrote (source ai_accepted) never replaces an answer the candidate gave themselves (source user), and never becomes one
 * by being submitted again unchanged.
 */
export const POST = ext(async (user, req) => {
  const body = (await req.json()) as SaveAnswersRequest;
  const db = await getDb();
  let saved = 0;
  for (const item of (body.items ?? []).slice(0, 60)) {
    const question = String(item.question || "").trim().slice(0, 500);
    const answer = String(item.answer || "").trim().slice(0, 4000);
    if (!question || !answer) continue;
    // Eligibility, EEO and legal answers live in the profile, set by hand — never learned from a form.
    if (SENSITIVE_KEYS.has(classifyField({ label: question, choice: item.kind === "choice" }).key)) continue;
    // What only the candidate answers (proficiency, debarment, cover letters…) is never kept to be offered again.
    if (ownerOnly(question)?.always) continue;
    const ai = item.source === "ai_accepted";
    if (ai && GENERIC.test(question.replace(/\s*\*\s*$/, "").trim())) continue;
    const normalized = normalizeQuestion(question, body.company);
    // Prose is kept per employer (it usually names them); short factual answers apply everywhere. What the agent chose for
    // a question about this posting's own place ("This role is based in Espoo, Finland. Are you willing to relocate?":
    // Xsolla) is this employer's too.
    const scoped = item.kind !== "choice" && answer.length > 60 || (ai && (normalized.includes("{company}") || POSTING_BOUND.test(question)));
    const company = scoped ? (body.company ?? "").trim().slice(0, 120) : "";
    const source = ai ? "ai_accepted" : "user";
    await db
      .insert(schema.answers)
      .values({ userId: user.id, question, normalized, company, answer, kind: item.kind === "choice" ? "choice" : "text", source, uses: 1 })
      .onConflictDoUpdate({
        target: [schema.answers.userId, schema.answers.normalized, schema.answers.company],
        // The same answer sent again keeps whose it was: an AI-written answer the filler re-entered from memory comes back
        // labelled "user", and is still the AI's. A changed answer is the sender's.
        set: { answer, question, source: sql`CASE WHEN ${schema.answers.answer} = excluded.answer THEN ${schema.answers.source} ELSE excluded.source END`, uses: sql`${schema.answers.uses} + 1`, updatedAt: new Date() },
        // The candidate's own answer stays theirs: only another of theirs replaces it.
        setWhere: sql`${schema.answers.source} <> 'user' OR excluded.source = 'user'`,
      });
    saved++;
  }
  return { saved };
});
