import { desc, eq } from "drizzle-orm";
import type { Bootstrap } from "@kestrel/shared";
import { getDb, schema } from "@/lib/db";
import { ext } from "@/lib/ext";
import { remaining } from "@/lib/plans";
import { primaryResume } from "@/lib/queries";

export const GET = ext(async (user): Promise<Bootstrap> => {
  const db = await getDb();
  const [answers, resume, draftsLeft] = await Promise.all([
    db.select().from(schema.answers).where(eq(schema.answers.userId, user.id)).orderBy(desc(schema.answers.updatedAt)).limit(500),
    primaryResume(user.id),
    remaining(user, "draft"),
  ]);
  return {
    user: { email: user.email, name: user.name, plan: user.plan },
    profile: user.profile,
    answers: answers.map((a) => ({ id: a.id, question: a.question, normalized: a.normalized, answer: a.answer, kind: a.kind, source: a.source, company: a.company || undefined })),
    resume: resume ? { id: resume.id, filename: resume.filename, mime: resume.mime, size: resume.size } : null,
    // The built-in drafter means drafting always works; a configured model just makes it better.
    ai: { enabled: true, draftsLeft },
  };
});
