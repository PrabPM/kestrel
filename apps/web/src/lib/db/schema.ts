import { boolean, index, integer, jsonb, pgTable, primaryKey, real, text, timestamp, uniqueIndex } from "drizzle-orm/pg-core";
import type { FillStats, Profile } from "@kestrel/shared";
import type { Source } from "../jobs/sources";

const id = () => text("id").primaryKey().$defaultFn(() => crypto.randomUUID());
const createdAt = () => timestamp("created_at", { withTimezone: true }).notNull().defaultNow();
const updatedAt = () => timestamp("updated_at", { withTimezone: true }).notNull().defaultNow();

export interface AutopilotSchedule {
  /** Start as soon as the browser next asks (set from the command line or an AI assistant: lib/ops.ts). */
  startRequested?: boolean;
  /** Start Autopilot by itself once a day, at `time` (the browser's local time, "HH:MM"). */
  enabled: boolean;
  time: string;
  /** How many of the best new matches to queue before it starts. */
  count: number;
  /** The local date ("YYYY-MM-DD") of the last scheduled run, so it runs once a day. */
  lastRunOn?: string;
}
export interface AutopilotSettings {
  /**
   * review = fill and leave the tab for the candidate; auto = submit when nothing is left to answer;
   * hybrid = submit when the posting's fit score is at least `hybridMin`, otherwise fill and leave it for review.
   */
  mode: "review" | "auto" | "hybrid";
  /** Hybrid mode's line: fit scores at or above it are submitted, the rest wait for the candidate. */
  hybridMin: number;
  dailyCap: number;
  /** Tick "I have read the privacy notice"-style acknowledgements on the candidate's behalf. */
  acceptConsent: boolean;
  /** Let grounded AI drafts be inserted without a human look. */
  autoDraft: boolean;
  /** Let the application agent (lib/agent) work through what the built-in filler left, when it is available. */
  agent: boolean;
  schedule: AutopilotSchedule;
  guard: AutopilotGuard;
}
/** Reputation rules (lib/guardrails.ts). */
export interface AutopilotGuard {
  /** At most this many applications to one employer within `companyDays` (0 = no limit). */
  perCompany: number;
  companyDays: number;
  /** Do not apply to postings scoring under this (0 = off). */
  minFit: number;
  /** Do not apply to the same role at the same employer again within this many days. */
  reapplyDays: number;
}
export const DEFAULT_GUARD: AutopilotGuard = { perCompany: 3, companyDays: 30, minFit: 55, reapplyDays: 180 };
export const DEFAULT_SCHEDULE: AutopilotSchedule = { enabled: false, time: "09:00", count: 10 };
export const DEFAULT_AUTOPILOT: AutopilotSettings = { mode: "auto", hybridMin: 75, dailyCap: 10, acceptConsent: true, autoDraft: true, agent: true, schedule: DEFAULT_SCHEDULE, guard: DEFAULT_GUARD };
/** Settings saved before a field existed read as the default for that field. */
export function autopilotSettings(raw: Partial<AutopilotSettings> | null | undefined): AutopilotSettings {
  const r = raw ?? {};
  // Owner's decisions: the mode is always "auto" (31 Oct 2026), and there is no supervised fill for anyone (8 Nov 2026):
  // the agent, unreviewed drafts and acknowledgements are always on, whatever an older saved setting says.
  return { ...DEFAULT_AUTOPILOT, ...r, mode: "auto", acceptConsent: true, autoDraft: true, agent: true, schedule: { ...DEFAULT_SCHEDULE, ...(r.schedule ?? {}) }, guard: { ...DEFAULT_GUARD, ...(r.guard ?? {}) } };
}

export const users = pgTable("users", {
  id: id(),
  email: text("email").notNull().unique(),
  name: text("name").notNull().default(""),
  passwordHash: text("password_hash").notNull(),
  plan: text("plan").$type<"free" | "pro">().notNull().default("free"),
  onboarded: boolean("onboarded").notNull().default(false),
  /** When the account proved it owns its email (lib/security.ts). Hosted mode asks for it before Autopilot runs. */
  emailVerifiedAt: timestamp("email_verified_at", { withTimezone: true }),
  /** Billing (lib/billing.ts): the Stripe customer, and when a paid plan ends (a week pass, a lapsed subscription). */
  stripeCustomerId: text("stripe_customer_id"),
  planUntil: timestamp("plan_until", { withTimezone: true }),
  profile: jsonb("profile").$type<Profile>().notNull(),
  /** Role families the feed is tuned to (see lib/jobs/roles.ts). */
  families: jsonb("families").$type<string[]>().notNull().default([]),
  autopilot: jsonb("autopilot").$type<AutopilotSettings>().notNull().default(DEFAULT_AUTOPILOT),
  resumeText: text("resume_text").notNull().default(""),
  createdAt: createdAt(),
});

/** One-use links sent by email: verify the address, reset the password. Only the hash is stored. */
export const authTokens = pgTable("auth_tokens", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  purpose: text("purpose").$type<"verify" | "reset">().notNull(),
  expiresAt: timestamp("expires_at", { withTimezone: true }).notNull(),
  usedAt: timestamp("used_at", { withTimezone: true }),
});

/** Failed sign-ins and reset requests, for rate limiting by email and by network address. */
export const authAttempts = pgTable("auth_attempts", {
  id: id(),
  key: text("key").notNull(),
  createdAt: createdAt(),
}, (t) => [index("auth_attempts_key").on(t.key, t.createdAt)]);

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
}, (t) => [
  index("jobs_family_active").on(t.family, t.active), index("jobs_board").on(t.source, t.board),
  // logApplication looks jobs up by page URL; without these every call scans the whole table.
  index("jobs_url").on(t.url), index("jobs_apply_url").on(t.applyUrl),
]);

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
  /** The applicant system it ran on ("workday", "greenhouse"…, or the host when unknown). */
  ats: text("ats").notNull().default(""),
  /** Where it ended, as a word (AutopilotStop in the extension): "submitted", "blockers", "stuck"… */
  stop: text("stop").notNull().default(""),
  steps: integer("steps").notNull().default(0),
  /** For a run that did not go through: the form's structure with nothing the candidate entered (lib/reliability.ts). */
  capture: jsonb("capture").$type<unknown>(),
  createdAt: createdAt(),
  updatedAt: updatedAt(),
}, (t) => [index("autopilot_user_state").on(t.userId, t.state), uniqueIndex("autopilot_user_job").on(t.userId, t.jobId)]);

export const usage = pgTable("usage", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").$type<"draft" | "tailor" | "parse" | "agent" | "rate">().notNull(),
  /** What was used, when one thing may be asked for many times (the application the agent works on): counted once. */
  ref: text("ref").notNull().default(""),
  createdAt: createdAt(),
}, (t) => [index("usage_user_kind").on(t.userId, t.kind, t.createdAt)]);

/**
 * Every employer board Kestrel knows on the applicant systems it reads, however it learned of it: the
 * starting list in lib/jobs/sources.ts, public lists of postings, the Common Crawl index of each
 * system's hosts, or a posting address the candidate used. Each refresh reads every board that is not
 * dead; a board that keeps failing is set aside and tried again a week later.
 */
export const boards = pgTable("boards", {
  source: text("source").$type<Source>().notNull(),
  board: text("board").notNull(),
  origin: text("origin").$type<"seed" | "list" | "crawl" | "seen">().notNull(),
  status: text("status").$type<"new" | "ok" | "empty" | "failing" | "dead">().notNull().default("new"),
  postings: integer("postings").notNull().default(0),
  failures: integer("failures").notNull().default(0),
  lastError: text("last_error").notNull().default(""),
  addedAt: createdAt(),
  checkedAt: timestamp("checked_at", { withTimezone: true }),
}, (t) => [primaryKey({ columns: [t.source, t.board] }), index("boards_status").on(t.status)]);

/** Progress of long discovery jobs (which Common Crawl page each pattern is on), by key. */
export const discoveryState = pgTable("discovery_state", {
  key: text("key").primaryKey(),
  value: jsonb("value").$type<Record<string, unknown>>().notNull(),
  updatedAt: updatedAt(),
});

/** The candidate's ratings of postings: what the feed learns their taste from. */
export const jobFeedback = pgTable("job_feedback", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  jobId: text("job_id").notNull(),
  /** +1 more like this, −1 not for me. */
  vote: real("vote").notNull(),
  /** What the posting was, kept so a rating outlives the posting itself. */
  features: jsonb("features").$type<string[]>().notNull(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("job_feedback_user_job").on(t.userId, t.jobId)]);

/** A model's reading of how well a posting fits the candidate (jobs/rate.ts), blended into the fit score. */
export const jobRatings = pgTable("job_ratings", {
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  jobId: text("job_id").notNull(),
  /** 0–100. */
  score: integer("score").notNull(),
  reason: text("reason").notNull().default(""),
  /** What the candidate's profile was when this was rated: a different key means it is due again. */
  profileKey: text("profile_key").notNull(),
  model: text("model").notNull().default(""),
  ratedAt: timestamp("rated_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [primaryKey({ columns: [t.userId, t.jobId] }), index("job_ratings_rated_at").on(t.ratedAt)]);

/**
 * What employers' emails said about applications (lib/outcomes.ts). From Gmail, only the verdict arrives: the
 * extension reads the mail in the candidate's browser and sends the kind, the rule and the application matched.
 * From forwarded mail (source "forward"), the sender and subject are kept too.
 */
export const outcomeEvents = pgTable("outcome_events", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  applicationId: text("application_id"),
  /** Who sent it: the domain only, from Gmail; the full address, from forwarded mail. */
  sender: text("sender").notNull().default(""),
  subject: text("subject").notNull().default(""),
  kind: text("kind").$type<"offer" | "rejection" | "interview" | "assessment" | "received">().notNull(),
  rule: text("rule").notNull().default(""),
  source: text("source").$type<"gmail" | "forward">().notNull(),
  /** A hash of the message's id in its mailbox: the same email is counted once. */
  key: text("key").notNull(),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull(),
  createdAt: createdAt(),
}, (t) => [uniqueIndex("outcome_events_user_key").on(t.userId, t.source, t.key), index("outcome_events_app").on(t.applicationId)]);

/** Each account's forwarding address: <token>@KESTREL_INBOUND_DOMAIN. */
export const mailInboxes = pgTable("mail_inboxes", {
  userId: text("user_id").primaryKey().references(() => users.id, { onDelete: "cascade" }),
  token: text("token").notNull().unique(),
  createdAt: createdAt(),
});

/** Forwarded mail, kept a few days: long enough for a verification code or link to be used, then deleted. */
export const inboundMail = pgTable("inbound_mail", {
  id: id(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  sender: text("sender").notNull().default(""),
  subject: text("subject").notNull().default(""),
  text: text("text").notNull().default(""),
  html: text("html").notNull().default(""),
  receivedAt: timestamp("received_at", { withTimezone: true }).notNull().defaultNow(),
}, (t) => [index("inbound_mail_user").on(t.userId, t.receivedAt)]);

/** The application agent's conversation for one page, so a step can be answered by any server, after a restart too. */
export const agentSessions = pgTable("agent_sessions", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  state: jsonb("state").$type<Record<string, unknown>>().notNull(),
  updatedAt: updatedAt(),
});

/** Work that outlasts a request (an agent step, a batch of drafts): the client asks about it by id until it is done. */
export const tickets = pgTable("tickets", {
  id: text("id").primaryKey(),
  userId: text("user_id").notNull().references(() => users.id, { onDelete: "cascade" }),
  kind: text("kind").notNull(),
  result: jsonb("result").$type<unknown>(),
  error: text("error"),
  status: integer("status"),
  createdAt: createdAt(),
}, (t) => [index("tickets_created").on(t.createdAt)]);

/** Applications received by the built-in practice employer (see /practice). */
export const practiceSubmissions = pgTable("practice_submissions", {
  id: id(),
  jobId: text("job_id").notNull().default(""),
  form: text("form").notNull(),
  payload: jsonb("payload").$type<Record<string, unknown>>().notNull(),
  createdAt: createdAt(),
});
