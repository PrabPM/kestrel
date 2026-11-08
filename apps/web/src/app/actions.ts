"use server";

import { and, eq } from "drizzle-orm";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { APPLICATION_STATUSES, ProfileSchema, emptyProfile, normalizeQuestion, type ApplicationStatus } from "@kestrel/shared";
import { logApplication } from "@/lib/applications";
import { createSession, destroySession, hashPassword, mintApiToken, mintPersonalToken, requireUser, revokeToken, verifyPassword } from "@/lib/auth";
import { setVote } from "@/lib/ops";
import { attempt, clientIp, forgetAttempts, limited, redeem, sendReset, sendVerification } from "@/lib/security";
import { getDb, schema } from "@/lib/db";
import { DEFAULT_AUTOPILOT, type AutopilotSettings } from "@/lib/db/schema";
import { enqueue, queueBest } from "@/lib/autopilot";
import { discover } from "@/lib/jobs/discovery";
import { startIngest } from "@/lib/jobs/ingest";
import { FAMILY_IDS } from "@/lib/jobs/roles";
import { LlmError, backendFor } from "@/lib/llm";
import { tailorResume, type Tailored } from "@/lib/llm/tasks";
import { remaining, spend } from "@/lib/plans";
import { MAX_RESUME_BYTES, resumeText } from "@/lib/resume";
import { jobById, jobFeatures, rateFeed } from "@/lib/queries";
import { inboxFor } from "@/lib/outcomes";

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
  if (await limited(`signup:${await clientIp()}`, 10, 3600_000)) return { error: "Too many new accounts from this network in the last hour. Try again later." };
  await attempt(`signup:${await clientIp()}`);
  const [user] = await db.insert(schema.users).values({ email, passwordHash: hashPassword(password), profile, families: [], autopilot: DEFAULT_AUTOPILOT }).returning({ id: schema.users.id });
  await sendVerification({ id: user.id, email }).catch((e) => console.error("[signup] verification email", e));
  await createSession(user.id);
  redirect("/onboarding");
}

export async function login(_: FormState, form: FormData): Promise<FormState> {
  const email = String(form.get("email") || "").trim().toLowerCase();
  const password = String(form.get("password") || "");
  const db = await getDb();
  // A brake on guessing: ten misses on one account, or thirty from one network, in fifteen minutes.
  const ip = await clientIp();
  if ((await limited(`login:${email}`, 10, 15 * 60_000)) || (await limited(`login-ip:${ip}`, 30, 15 * 60_000))) return { error: "Too many attempts. Wait fifteen minutes, or reset your password." };
  const [user] = await db.select().from(schema.users).where(eq(schema.users.email, email)).limit(1);
  // Same message either way, so the form does not reveal which emails have accounts.
  if (!user || !verifyPassword(password, user.passwordHash)) { await attempt(`login:${email}`, `login-ip:${ip}`); return { error: "That email and password do not match" }; }
  await forgetAttempts(`login:${email}`);
  await createSession(user.id);
  redirect(user.onboarded ? "/app/jobs" : "/onboarding");
}

/** Sends a reset link if the account exists; says the same either way. */
export async function forgotPassword(_: FormState, form: FormData): Promise<FormState> {
  const email = String(form.get("email") || "").trim().toLowerCase();
  const ip = await clientIp();
  const done: FormState = { ok: "If an account uses that email, a link to choose a new password is on its way. It works for one hour." };
  if (await limited(`reset:${email}`, 3, 3600_000) || await limited(`reset-ip:${ip}`, 20, 3600_000)) return done;
  await attempt(`reset:${email}`, `reset-ip:${ip}`);
  const db = await getDb();
  const [user] = await db.select({ id: schema.users.id, email: schema.users.email }).from(schema.users).where(eq(schema.users.email, email)).limit(1);
  if (user) await sendReset(user).catch((e) => console.error("[reset] email", e));
  return done;
}

export async function resetPassword(_: FormState, form: FormData): Promise<FormState> {
  const password = String(form.get("password") || "");
  if (password.length < 8) return { error: "Use at least 8 characters for your password" };
  const userId = await redeem(String(form.get("token") || ""), "reset");
  if (!userId) return { error: "This link has expired or was already used. Ask for a new one." };
  const db = await getDb();
  // A new password signs every other browser out, and proves the email (the link went to it).
  await db.update(schema.users).set({ passwordHash: hashPassword(password), emailVerifiedAt: new Date() }).where(eq(schema.users.id, userId));
  await db.delete(schema.sessions).where(eq(schema.sessions.userId, userId));
  const [u] = await db.select({ email: schema.users.email }).from(schema.users).where(eq(schema.users.id, userId));
  if (u) await forgetAttempts(`login:${u.email}`);
  await createSession(userId);
  redirect("/app/jobs");
}

export async function resendVerification(): Promise<void> {
  const user = await requireUser();
  if (user.emailVerifiedAt || await limited(`verify:${user.id}`, 5, 3600_000)) return;
  await attempt(`verify:${user.id}`);
  await sendVerification(user);
  revalidatePath("/app", "layout");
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

/** Starts reading every known employer board; the Roles page shows how far it has got. */
export async function refreshJobs(): Promise<void> {
  await requireUser();
  startIngest();
  revalidatePath("/app/jobs");
}

/** Has the model rate the best-placed postings it has not rated yet, in the background. */
export async function rateWithAi(): Promise<void> {
  const user = await requireUser();
  void rateFeed(user).catch(() => {});
  revalidatePath("/app/jobs");
}

/** Looks for more employers on every platform (public lists, the Common Crawl index), then refreshes. */
export async function findEmployers(): Promise<void> {
  await requireUser();
  void discover().then(() => startIngest()).catch(() => {});
  revalidatePath("/app/jobs");
}

/** "More like this" (up), "Not for me" (down), or take the rating back (clear). */
export async function rateJob(form: FormData): Promise<void> {
  const user = await requireUser();
  const how = String(form.get("vote"));
  await setVote(user, String(form.get("jobId")), how === "down" ? "down" : how === "clear" ? "clear" : "up");
  revalidatePath("/app", "layout");
}

/** A token for the command line, the MCP server or a script. Shown once. */
export async function createPersonalToken(label: string): Promise<string> {
  const user = await requireUser();
  return mintPersonalToken(user.id, label);
}

export async function revokePersonalToken(form: FormData): Promise<void> {
  const user = await requireUser();
  await revokeToken(user.id, String(form.get("id")));
  revalidatePath("/app/connect");
}

/** Forgets every rating: the feed goes back to the profile alone. */
export async function resetTaste(): Promise<void> {
  const user = await requireUser();
  const db = await getDb();
  await db.delete(schema.jobFeedback).where(eq(schema.jobFeedback.userId, user.id));
  revalidatePath("/app", "layout");
}

// ---- autopilot ----------------------------------------------------------------

export async function queueJob(form: FormData): Promise<void> {
  const user = await requireUser();
  await enqueue(user.id, [String(form.get("jobId"))], user.profile.preferences.excludeCompanies);
  revalidatePath("/app", "layout");
}

/** Queue the best-fitting postings the candidate has not acted on yet. */
export async function queueTop(form: FormData): Promise<void> {
  const user = await requireUser();
  const n = Math.min(25, Math.max(1, Number(form.get("n")) || 5));
  // Practice postings are queued regardless of fit; real ones only when they fit well and carry no blocker.
  await queueBest(user, n, { practice: form.get("practice") === "1" });
  revalidatePath("/app", "layout");
}

export async function updateAutopilot(form: FormData): Promise<void> {
  const user = await requireUser();
  const mode = String(form.get("mode"));
  const time = String(form.get("scheduleTime") || "09:00");
  const settings: AutopilotSettings = {
    mode: "auto", // always: there is no review mode (owner's decision, 31 Oct 2026)
    hybridMin: Math.min(100, Math.max(1, Math.round(Number(form.get("hybridMin")) || DEFAULT_AUTOPILOT.hybridMin))),
    dailyCap: Math.min(40, Math.max(1, Number(form.get("dailyCap")) || 10)),
    // No supervised fill (owner's decision, 8 Nov 2026): these are always on and no longer offered as switches.
    acceptConsent: true,
    autoDraft: true,
    agent: true,
    schedule: {
      enabled: form.get("scheduleEnabled") === "on",
      time: /^\d{2}:\d{2}$/.test(time) ? time : "09:00",
      count: Math.min(25, Math.max(1, Number(form.get("scheduleCount")) || 10)),
      // Changing the time does not make today's run happen twice.
      lastRunOn: user.autopilot.schedule.lastRunOn,
    },
    guard: {
      perCompany: Math.min(50, Math.max(0, Math.round(Number(form.get("perCompany") ?? DEFAULT_AUTOPILOT.guard.perCompany)))),
      companyDays: Math.min(365, Math.max(1, Math.round(Number(form.get("companyDays")) || DEFAULT_AUTOPILOT.guard.companyDays))),
      minFit: Math.min(100, Math.max(0, Math.round(Number(form.get("minFit") ?? DEFAULT_AUTOPILOT.guard.minFit)))),
      reapplyDays: Math.min(730, Math.max(0, Math.round(Number(form.get("reapplyDays") ?? DEFAULT_AUTOPILOT.guard.reapplyDays)))),
    },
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

/** Gives the account its forwarding address (mail forwarded there is read for employers' replies and codes). */
export async function createInbox(): Promise<void> {
  const user = await requireUser();
  await inboxFor(user.id, true);
  revalidatePath("/app/insights");
}

