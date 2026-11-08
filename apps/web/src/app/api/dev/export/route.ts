import { NextResponse } from "next/server";
import { asc, eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";

/**
 * Development only: one account's profile and saved answers, as a seed folder holds them, so what a job search taught
 * Kestrel (the candidate's answers, drafts they accepted) survives a fresh clone. Used by `npm run export -w @kestrel/web`.
 * Refuses to run in production, off-host, or for a page on another site (8 Nov 2026).
 */
export async function POST(req: Request) {
  const host = new URL(req.url).hostname;
  const origin = req.headers.get("origin");
  const local = (h: string) => ["localhost", "127.0.0.1"].includes(h);
  if (process.env.NODE_ENV === "production" || !local(host) || (origin && !local(new URL(origin).hostname))) return NextResponse.json({ error: "Not available" }, { status: 404 });
  const { email } = (await req.json().catch(() => ({}))) as { email?: string };
  const db = await getDb();
  const [user] = await db.select().from(schema.users).where(eq(schema.users.email, String(email || "").trim().toLowerCase())).limit(1);
  if (!user) return NextResponse.json({ error: "No account with that email" }, { status: 404 });
  const answers = await db.select().from(schema.answers).where(eq(schema.answers.userId, user.id)).orderBy(asc(schema.answers.company), asc(schema.answers.question));
  return NextResponse.json({
    profile: user.profile,
    families: user.families,
    answers: answers.map((a) => ({ company: a.company || undefined, question: a.question, answer: a.answer, kind: a.kind })),
  });
}
