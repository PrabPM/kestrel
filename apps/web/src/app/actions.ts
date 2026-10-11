"use server";

import { and, eq, inArray } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { APPLICATION_STATUSES, ProfileSchema, emptyProfile, normalizeQuestion, type ApplicationStatus } from "@kestrel/shared";
import { logApplication } from "@/lib/applications";
import { createSession, destroySession, hashPassword, mintApiToken, requireUser, verifyPassword } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import { DEFAULT_AUTOPILOT, type AutopilotSettings } from "@/lib/db/schema";
import { ingest } from "@/lib/jobs/ingest";
import { FAMILY_IDS, companyExcluder } from "@/lib/jobs/roles";
import { LlmError, backendFor } from "@/lib/llm";
import { tailorResume, type Tailored } from "@/lib/llm/tasks";
import { remaining, spend } from "@/lib/plans";
import { MAX_RESUME_BYTES, resumeText } from "@/lib/resume";
import { feed, jobById } from "@/lib/queries";

export interface FormState { error?: string; ok?: string }

// ---- account ------------------------------------------------------------------

export async function signup(_: FormState, form: FormData): Promise<FormState> {
  const email = String(form.get("email") || "").trim().toLowerCase();
  const password = String(form.get("password") || "");
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return { error: "Enter a valid email address" };
  if (password.length < 8) return { error: "Use at least 8 characters for your password" };
  const db = await getDb();
  const [taken] = await db.select({ id: schema.users.id }).from(schema.users).where(eq(schema.users.email, email)).limit(1);
  if (taken) return { error: "An account with this email already exists — sign in instead" };
  const profile = emptyProfile();
  profile.basics.email = email;
  const [user] = await db.insert(schema.users).values({ email, passwordHash: hashPassword(password), profile, families: [], autopilot: DEFAULT_AUTOPILOT }).returning({ id: schema.users.id });
  await createSession(user.id);
  redirect("/onboarding");
}

export async function login(_: FormState, form: FormData): Promise<FormState> {
  const email = String(form.get("email") || "").trim().toLowerCase();
  const password = String(form.get("password") || "");
  const db = await getDb();
  const [user] = await db.select().from(schema.users).where(eq(schema.users.email, email)).limit(1);
  // Same message either way, so the form does not reveal which emails have accounts.
  if (!user || !verifyPassword(password, user.passwordHash)) return { error: "That email and password do not match" };
  await createSession(user.id);
  redirect(user.onboarded ? "/app/jobs" : "/onboarding");
}

export async function logout(): Promise<void> {
  await destroySession();
  redirect("/");
}

export async function deleteAccount(): Promise<void> {
  const user = await requireUser();
  const db = await getDb();
  await db.delete(schema.users).where(eq(schema.users.id, user.id)); // cascades to everything the person owns
  await destroySession();
  redirect("/");
}

// ---- profile ------------------------------------------------------------------

export async function saveProfile(json: string): Promise<FormState> {
  const user = await requireUser();
  const parsed = ProfileSchema.safeParse(JSON.parse(json));
  if (!parsed.success) return { error: "Some profile fields are not valid" };
  const p = parsed.data;
  const db = await getDb();
  await db.update(schema.users).set({ profile: p, name: `${p.basics.firstName} ${p.basics.lastName}`.trim() || user.name }).where(eq(schema.users.id, user.id));
  revalidatePath("/app", "layout");
  return { ok: "Saved" };
}

export async function finishOnboarding(json: string, families: string[]): Promise<FormState> {
  const user = await requireUser();
  const res = await saveProfile(json);
  if (res.error) return res;
  const picked = families.filter((f) => FAMILY_IDS.includes(f));
  const db = await getDb();
  await db.update(schema.users).set({ onboarded: true, families: picked }).where(eq(schema.users.id, user.id));
  redirect("/app/jobs?welcome=1");
}

export async function setFamilies(form: FormData): Promise<void> {
  const user = await requireUser();
  const picked = form.getAll("family").map(String).filter((f) => FAMILY_IDS.includes(f));
  const db = await getDb();
  await db.update(schema.users).set({ families: picked }).where(eq(schema.users.id, user.id));
  revalidatePath("/app", "layout");
}

// ---- answers ------------------------------------------------------------------

export async function saveAnswer(form: FormData): Promise<void> {
  const user = await requireUser();
  const question = String(form.get("question") || "").trim().slice(0, 500);
  const answer = String(form.get("answer") || "").trim().slice(0, 4000);
  const id = String(form.get("id") || "");
  const company = String(form.get("company") || "").trim().slice(0, 120);
  if (!question || !answer) return;
  const db = await getDb();
  const normalized = normalizeQuestion(question, company || undefined);
  if (id) await db.update(schema.answers).set({ question, answer, normalized, company, updatedAt: new Date() }).where(and(eq(schema.answers.id, id), eq(schema.answers.userId, user.id)));
  else await db.insert(schema.answers).values({ userId: user.id, question, answer, normalized, company, kind: answer.length < 40 ? "choice" : "text" })
    .onConflictDoUpdate({ target: [schema.answers.userId, schema.answers.normalized, schema.answers.company], set: { answer, question, updatedAt: new Date() } });
  revalidatePath("/app/answers");
}

export async function deleteAnswer(form: FormData): Promise<void> {
  const user = await requireUser();
  const db = await getDb();
  await db.delete(schema.answers).where(and(eq(schema.answers.id, String(form.get("id"))), eq(schema.answers.userId, user.id)));
  revalidatePath("/app/answers");
}

// ---- the candidate's own history ----------------------------------------------

const DOC_KINDS = ["work", "project", "writing", "other"] as const;
const DOC_MAX = 400_000; // characters: a long story bank is about a quarter of this

export async function saveDocument(form: FormData): Promise<void> {
  const user = await requireUser();
  const id = String(form.get("id") || "");
  const title = String(form.get("title") || "").trim().slice(0, 120);
  const kind = DOC_KINDS.find((k) => k === form.get("kind")) ?? "other";
  let body = String(form.get("text") || "");
  const file = form.get("file");
  if (file instanceof File && file.size > 0 && file.size <= MAX_RESUME_BYTES) {
    const bytes = new Uint8Array(await file.arrayBuffer());
    // A PDF is read for its text; anything else is taken to be text already.
    body = /pdf$/i.test(file.type) || /\.pdf$/i.test(file.name) ? await resumeText(bytes, "application/pdf").catch(() => "") : new TextDecoder().decode(bytes);
  }
  body = body.replace(/\r/g, "").trim().slice(0, DOC_MAX);
  if (!title || !body) return;
  const words = body.split(/\s+/).length;
  const db = await getDb();
  if (id) await db.update(schema.documents).set({ title, kind, text: body, words, updatedAt: new Date() }).where(and(eq(schema.documents.id, id), eq(schema.documents.userId, user.id)));
  else await db.insert(schema.documents).values({ userId: user.id, title, kind, text: body, words })
    .onConflictDoUpdate({ target: [schema.documents.userId, schema.documents.title], set: { kind, text: body, words, updatedAt: new Date() } });
  revalidatePath("/app/history");
}

export async function deleteDocument(form: FormData): Promise<void> {
  const user = await requireUser();
  const db = await getDb();
  await db.delete(schema.documents).where(and(eq(schema.documents.id, String(form.get("id"))), eq(schema.documents.userId, user.id)));
  revalidatePath("/app/history");
}

// ---- tracker ------------------------------------------------------------------

export async function setApplicationStatus(form: FormData): Promise<void> {
  const user = await requireUser();
  const status = String(form.get("status")) as ApplicationStatus;
  if (!APPLICATION_STATUSES.includes(status)) return;
  const db = await getDb();
  await db.update(schema.applications)
    .set({ status, updatedAt: new Date(), ...(status === "applied" ? { appliedAt: new Date() } : {}) })
    .where(and(eq(schema.applications.id, String(form.get("id"))), eq(schema.applications.userId, user.id)));
  revalidatePath("/app/tracker");
}

export async function deleteApplication(form: FormData): Promise<void> {
  const user = await requireUser();
  const db = await getDb();
  await db.delete(schema.applications).where(and(eq(schema.applications.id, String(form.get("id"))), eq(schema.applications.userId, user.id)));
  revalidatePath("/app/tracker");
}

export async function saveJob(form: FormData): Promise<void> {
  const user = await requireUser();
  const hit = await jobById(user, String(form.get("jobId")));
  if (!hit) return;
  await logApplication({ userId: user.id, jobId: hit.job.id, url: hit.job.applyUrl, title: hit.job.title, company: hit.job.company, location: hit.job.location, ats: hit.job.source, status: "saved", via: "manual" });
  revalidatePath("/app", "layout");
}

// ---- jobs ---------------------------------------------------------------------

export async function refreshJobs(): Promise<void> {
  await requireUser();
  await ingest();
  revalidatePath("/app", "layout");
}

// ---- autopilot ----------------------------------------------------------------

async function enqueue(userId: string, jobIds: string[], excludeCompanies: string[] = []): Promise<number> {
  if (!jobIds.length) return 0;
  const db = await getDb();
  const blocked = companyExcluder(excludeCompanies);
  // An excluded employer can never be queued, whatever page the request came from.
  const rows = (await db.select().from(schema.jobs).where(inArray(schema.jobs.id, jobIds))).filter((j) => j.source === "practice" || !blocked(j.company));
  if (!rows.length) return 0;
  const inserted = await db.insert(schema.autopilotRuns)
    .values(rows.map((j) => ({ userId, jobId: j.id, url: j.applyUrl, title: j.title, company: j.company })))
    .onConflictDoNothing({ target: [schema.autopilotRuns.userId, schema.autopilotRuns.jobId] })
    .returning({ id: schema.autopilotRuns.id });
  return inserted.length;
}

export async function queueJob(form: FormData): Promise<void> {
  const user = await requireUser();
  await enqueue(user.id, [String(form.get("jobId"))], user.profile.preferences.excludeCompanies);
  revalidatePath("/app", "layout");
}

/** Queue the best-fitting postings the candidate has not acted on yet. */
export async function queueTop(form: FormData): Promise<void> {
  const user = await requireUser();
  const n = Math.min(25, Math.max(1, Number(form.get("n")) || 5));
  const practiceOnly = form.get("practice") === "1";
  // Practice postings are queued regardless of fit; real ones only when they fit well and carry no blocker.
  const { jobs } = await feed(user, practiceOnly ? {} : { band: "good" });
  const picks = jobs.filter((s) => !s.state && (practiceOnly ? s.job.source === "practice" : s.job.source !== "practice" && !s.fit.flags.length)).slice(0, n);
  await enqueue(user.id, picks.map((s) => s.job.id), user.profile.preferences.excludeCompanies);
  revalidatePath("/app", "layout");
}

export async function updateAutopilot(form: FormData): Promise<void> {
  const user = await requireUser();
  const settings: AutopilotSettings = {
    mode: form.get("mode") === "auto" ? "auto" : "review",
    dailyCap: Math.min(40, Math.max(1, Number(form.get("dailyCap")) || 10)),
    acceptConsent: form.get("acceptConsent") === "on",
    autoDraft: form.get("autoDraft") === "on",
  };
  const db = await getDb();
  await db.update(schema.users).set({ autopilot: settings }).where(eq(schema.users.id, user.id));
  revalidatePath("/app/autopilot");
}

export async function runAction(form: FormData): Promise<void> {
  const user = await requireUser();
  const db = await getDb();
  const where = and(eq(schema.autopilotRuns.id, String(form.get("id"))), eq(schema.autopilotRuns.userId, user.id));
  if (form.get("do") === "retry") await db.update(schema.autopilotRuns).set({ state: "queued", reason: "", updatedAt: new Date() }).where(where);
  else await db.delete(schema.autopilotRuns).where(where);
  revalidatePath("/app/autopilot");
}

// ---- extension ----------------------------------------------------------------

/** Returns a fresh token for the Connect page to hand to the extension. Shown to the browser once, stored hashed. */
export async function mintExtensionToken(): Promise<string> {
  const user = await requireUser();
  return mintApiToken(user.id);
}

// ---- tailoring ----------------------------------------------------------------

export interface TailorState { error?: string; result?: Tailored; left?: number | null }

export async function tailor(_: TailorState, form: FormData): Promise<TailorState> {
  const user = await requireUser();
  const hit = await jobById(user, String(form.get("jobId")));
  if (!hit) return { error: "That posting is no longer available" };
  if (!user.profile.experience.length) return { error: "Add your work history to your profile first" };
  const left = await remaining(user, "tailor");
  if (left !== null && left <= 0) return { error: "You have used this week's free tailored resumes. Upgrade to Pro for unlimited." };
  try {
    const result = await tailorResume(user.profile, { title: hit.job.title, company: hit.job.company, description: hit.job.description }, backendFor(user.email));
    if (result.via === "model") await spend(user, "tailor");
    return { result, left: left === null ? null : result.via === "model" ? left - 1 : left };
  } catch (e) {
    if (e instanceof LlmError) return { error: e.message };
    throw e;
  }
}
