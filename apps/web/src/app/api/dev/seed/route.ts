import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { ProfileSchema, normalizeQuestion } from "@kestrel/shared";
import { hashPassword, mintPersonalToken } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import { DEFAULT_AUTOPILOT } from "@/lib/db/schema";
import { FAMILY_IDS } from "@/lib/jobs/roles";
import { resumeText } from "@/lib/resume";

/**
 * Development only: create or update one account from a JSON document, so a
 * person's profile can live in a file instead of being typed in. Used by
 * `npm run seed -w @kestrel/web`. Refuses to run in production and off-host.
 */
interface Seed {
  email: string;
  password?: string;
  profile: unknown;
  families?: string[];
  answers?: Array<{ question: string; answer: string; company?: string; kind?: "text" | "choice" }>;
  resume?: { filename: string; mime: string; base64: string };
  /** The candidate's own record (story bank, project write-ups): see lib/llm/knowledge.ts. */
  documents?: Array<{ title: string; kind?: "work" | "project" | "writing" | "other"; text: string }>;
  /** Also mint a personal API token and return it. */
  token?: boolean;
  /** Development only: put a test account on a plan without Stripe (e.g. "pro" so a UAT is not stopped by the free draft allowance). */
  plan?: "free" | "pro";
}

export async function POST(req: Request) {
  const host = new URL(req.url).hostname;
  if (process.env.NODE_ENV === "production" || !["localhost", "127.0.0.1"].includes(host)) return NextResponse.json({ error: "Not available" }, { status: 404 });
  const body = (await req.json()) as Seed;
  const email = String(body.email || "").trim().toLowerCase();
  const parsed = ProfileSchema.safeParse(body.profile);
  if (!email || !parsed.success) return NextResponse.json({ error: "email and a valid profile are required", issues: parsed.success ? undefined : parsed.error.issues.slice(0, 5) }, { status: 400 });
  const profile = parsed.data;
  const families = (body.families ?? []).filter((f) => FAMILY_IDS.includes(f));
  const name = `${profile.basics.firstName} ${profile.basics.lastName}`.trim();
  const db = await getDb();

  let [user] = await db.select().from(schema.users).where(eq(schema.users.email, email)).limit(1);
  const plan = body.plan === "pro" || body.plan === "free" ? { plan: body.plan, planUntil: null } : {};
  if (!user) {
    if (!body.password || body.password.length < 8) return NextResponse.json({ error: "a password of 8+ characters is required for a new account" }, { status: 400 });
    [user] = await db.insert(schema.users).values({ email, name, passwordHash: hashPassword(body.password), profile, families, autopilot: DEFAULT_AUTOPILOT, onboarded: true, emailVerifiedAt: new Date(), ...plan }).returning();
  } else {
    await db.update(schema.users).set({ name, profile, families, onboarded: true, ...plan, ...(body.password ? { passwordHash: hashPassword(body.password) } : {}) }).where(eq(schema.users.id, user.id));
  }

  if (body.resume) {
    const bytes = Buffer.from(body.resume.base64, "base64");
    const text = await resumeText(new Uint8Array(bytes), body.resume.mime).catch(() => "");
    await db.delete(schema.resumes).where(eq(schema.resumes.userId, user.id));
    await db.insert(schema.resumes).values({ userId: user.id, filename: body.resume.filename, mime: body.resume.mime, size: bytes.length, data: body.resume.base64 });
    await db.update(schema.users).set({ resumeText: text.slice(0, 60000) }).where(eq(schema.users.id, user.id));
  }

  let answers = 0;
  for (const a of body.answers ?? []) {
    if (!a.question?.trim() || !a.answer?.trim()) continue;
    const company = (a.company ?? "").trim();
    await db.insert(schema.answers)
      .values({ userId: user.id, question: a.question.trim(), normalized: normalizeQuestion(a.question, company || undefined), company, answer: a.answer.trim(), kind: a.kind ?? (a.answer.length < 40 ? "choice" : "text") })
      .onConflictDoUpdate({ target: [schema.answers.userId, schema.answers.normalized, schema.answers.company], set: { answer: a.answer.trim(), question: a.question.trim(), updatedAt: new Date() } });
    answers++;
  }
  let documents = 0;
  for (const d of body.documents ?? []) {
    const text = String(d.text || "").replace(/\r/g, "").trim();
    const title = String(d.title || "").trim().slice(0, 120);
    if (!title || !text) continue;
    const kind = (["work", "project", "writing", "other"] as const).find((k) => k === d.kind) ?? "other";
    const words = text.split(/\s+/).length;
    await db.insert(schema.documents).values({ userId: user.id, title, kind, text, words })
      .onConflictDoUpdate({ target: [schema.documents.userId, schema.documents.title], set: { kind, text, words, updatedAt: new Date() } });
    documents++;
  }
  // Asked for: a personal API token, for the command line or a test script on this machine.
  const token = body.token ? await mintPersonalToken(user.id, "Seeded (development)") : undefined;
  return NextResponse.json({ ok: true, userId: user.id, email, families, answers, documents, resume: !!body.resume, token });
}
