import { boolean, index, integer, jsonb, pgTable, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import type { FillStats, Profile } from "@kestrel/shared";
import type { Source } from "../jobs/sources";

const id = () => text("id").primaryKey().$defaultFn(() => crypto.randomUUID());
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

export interface AutopilotSettings {
  /** review = fill and leave the tab for the candidate; auto = submit when nothing is left to answer. */
  mode: "review" | "auto";
  dailyCap: number;
  /** Tick "I have read the privacy notice"-style acknowledgements on the candidate's behalf. */
  acceptConsent: boolean;
  /** Let grounded AI drafts be inserted without a human look. */
  autoDraft: boolean;
}
export const DEFAULT_AUTOPILOT: AutopilotSettings = { mode: "review", dailyCap: 10, acceptConsent: false, autoDraft: true };

export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull().unique(),
  name: text("name").notNull().default(""),
  passwordHash: text("password_hash").notNull(),
  plan: text("plan").$type<"free" | "pro">().notNull().default("free"),
  onboarded: boolean("onboarded").notNull().default(false),
  profile: jsonb("profile").$type<Profile>().notNull(),
  /** Role families the feed is tuned to (see lib/jobs/roles.ts). */
  families: jsonb("families").$type<string[]>().notNull().default([]),
  autopilot: jsonb("autopilot").$type<AutopilotSettings>().notNull().default(DEFAULT_AUTOPILOT),
  resumeText: text("resume_text").notNull().default(""),
  createdAt: createdAt(),
});

export const sessions = pgTable("sessions", {
  /** SHA-256 of the cookie value; the raw token never touches the database. */
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
});

export const apiTokens = pgTable("api_tokens", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  tokenHash: text("token_hash").notNull().unique(),
  label: text("label").notNull().default("Chrome extension"),
  createdAt: createdAt(),
  lastUsedAt: timestamp("last_used_at", { withTimezone: true }),
});

export const resumes = pgTable("resumes", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  filename: text("filename").notNull(),
  mime: text("mime").notNull(),
  size: integer("size").notNull(),
  /** Base64 for now; move to object storage (S3/R2) before real traffic. */
  data: text("data").notNull(),
  createdAt: createdAt(),
}, (t) => [index("resumes_user").on(t.userId)]);

export const answers = pgTable("answers", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  question: text("question").notNull(),
  normalized: text("normalized").notNull(),
  /** Employer the answer was written for; "" for answers that apply anywhere. */
  company: text("company").notNull().default(""),
  answer: text("answer").notNull(),
  kind: text("kind").$type<"text" | "choice">().notNull().default("text"),
  source: text("source").$type<"user" | "ai_accepted">().notNull().default("user"),
  uses: integer("uses").notNull().default(0),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex("answers_user_normalized_company").on(t.userId, t.normalized, t.company)]);

/**
 * The candidate's own record, in their own words: a story bank, project write-ups, a performance review,
 * anything they would draw on to answer "tell us about a time…". Searched, passage by passage, when an
 * answer is drafted (lib/llm/knowledge.ts). `kind` is what a passage is introduced as to the model:
 * work done for an employer and a side project must never be confused.
 */
export const documents = pgTable("documents", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  title: text("title").notNull(),
  kind: text("kind").$type<"work" | "project" | "writing" | "other">().notNull().default("other"),
  text: text("text").notNull(),
  words: integer("words").notNull().default(0),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [uniqueIndex("documents_user_title").on(t.userId, t.title)]);

export const jobs = pgTable("jobs", {
  /** `${source}:${board}:${externalId}` */
  id: text("id").primaryKey(),
  source: text("source").$type<Source | "practice">().notNull(),
  board: text("board").notNull(),
  company: text("company").notNull(),
  title: text("title").notNull(),
  family: text("family").notNull().default("other"),
  level: integer("level").notNull().default(0),
  location: text("location").notNull().default(""),
  remote: boolean("remote").notNull().default(false),
  department: text("department").notNull().default(""),
  url: text("url").notNull(),
  applyUrl: text("apply_url").notNull(),
  description: text("description").notNull().default(""),
  compensation: text("compensation").notNull().default(""),
  postedAt: timestamp("posted_at", { withTimezone: true }),
  firstSeenAt: timestamp("first_seen_at", { withTimezone: true }).notNull().defaultNow(),
  /** Bumped on every ingest that still sees the posting on the employer's own board. */
  lastSeenAt: timestamp("last_seen_at", { withTimezone: true }).notNull().defaultNow(),
  active: boolean("active").notNull().default(true),
}, (t) => [index("jobs_family_active").on(t.family, t.active), index("jobs_board").on(t.source, t.board)]);

export const applications = pgTable("applications", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  jobId: text("job_id"),
  url: text("url").notNull(),
  title: text("title").notNull(),
  company: text("company").notNull().default(""),
  location: text("location").notNull().default(""),
  ats: text("ats").notNull().default(""),
  status: text("status").$type<"saved" | "applied" | "interviewing" | "offer" | "rejected">().notNull().default("saved"),
  via: text("via").$type<"extension" | "autopilot" | "manual">().notNull().default("extension"),
  stats: jsonb("stats").$type<FillStats | null>(),
  notes: text("notes").notNull().default(""),
  appliedAt: timestamp("applied_at", { withTimezone: true }),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("applications_user").on(t.userId, t.status)]);

/** One row per job Autopilot has been asked to apply to. */
export const autopilotRuns = pgTable("autopilot_runs", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  jobId: text("job_id").notNull(),
  url: text("url").notNull(),
  title: text("title").notNull(),
  company: text("company").notNull(),
  /** queued → running → submitted | ready (filled, awaiting the candidate) | needs_you | failed | skipped */
  state: text("state").$type<"queued" | "running" | "submitted" | "ready" | "needs_you" | "failed" | "skipped">().notNull().default("queued"),
  reason: text("reason").notNull().default(""),
  /** The fill report: every field, what was entered and where the value came from. */
  receipt: jsonb("receipt").$type<unknown>(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("autopilot_user_state").on(t.userId, t.state), uniqueIndex("autopilot_user_job").on(t.userId, t.jobId)]);

export const usage = pgTable("usage", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").$type<"draft" | "tailor" | "parse">().notNull(),
  createdAt: createdAt(),
}, (t) => [index("usage_user_kind").on(t.userId, t.kind, t.createdAt)]);

/** Applications received by the built-in practice employer (see /practice). */
export const practiceSubmissions = pgTable("practice_submissions", {
  id: id(),
  jobId: text("job_id").notNull().default(""),
  form: text("form").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  createdAt: createdAt(),
});
