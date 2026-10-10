import { sql } from "drizzle-orm";
import { SENSITIVE_KEYS, classifyField, normalizeQuestion, type SaveAnswersRequest } from "@kestrel/shared";
import { getDb, schema } from "@/lib/db";
import { ext } from "@/lib/ext";

/** Remembers what the candidate submitted, keyed by the question with the employer's name factored out. */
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
    const normalized = normalizeQuestion(question, body.company);
    // Prose is kept per employer (it usually names them); short factual answers apply everywhere.
    const company = item.kind === "choice" || answer.length <= 60 ? "" : (body.company ?? "").trim().slice(0, 120);
    await db
      .insert(schema.answers)
      .values({ userId: user.id, question, normalized, company, answer, kind: item.kind === "choice" ? "choice" : "text", source: item.source === "ai_accepted" ? "ai_accepted" : "user", uses: 1 })
      .onConflictDoUpdate({ target: [schema.answers.userId, schema.answers.normalized, schema.answers.company], set: { answer, question, uses: sql`${schema.answers.uses} + 1`, updatedAt: new Date() } });
    saved++;
  }
  return { saved };
});
