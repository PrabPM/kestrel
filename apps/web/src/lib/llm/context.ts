import { desc, eq } from "drizzle-orm";
import { getDb, schema } from "../db";
import type { DraftContext } from "./tasks";

/** Everything of the candidate's own that a draft may be written from: their documents, their own past answers, their resume. */
export async function draftContextFor(userId: string): Promise<DraftContext> {
  const db = await getDb();
  const [documents, answers, [user]] = await Promise.all([
    db.select({ id: schema.documents.id, title: schema.documents.title, kind: schema.documents.kind, text: schema.documents.text }).from(schema.documents).where(eq(schema.documents.userId, userId)),
    // Their own words only: a draft they accepted is the model's writing, and must not teach the model how they write.
    db.select({ question: schema.answers.question, answer: schema.answers.answer, source: schema.answers.source }).from(schema.answers).where(eq(schema.answers.userId, userId)).orderBy(desc(schema.answers.updatedAt)).limit(200),
    db.select({ resumeText: schema.users.resumeText }).from(schema.users).where(eq(schema.users.id, userId)).limit(1),
  ]);
  return { documents, samples: answers.filter((a) => a.source === "user").map(({ question, answer }) => ({ question, answer })), resume: user?.resumeText ?? "" };
}
