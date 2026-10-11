import type { Profile } from "./schema";

/** Wire contract between the extension and the web app's `/api/ext/*` routes. */

export interface SavedAnswer {
  id: string;
  question: string;
  /** `normalizeQuestion(question, company)` at save time. */
  normalized: string;
  answer: string;
  kind: "text" | "choice";
  source: "user" | "ai_accepted";
  /** The employer this answer was written for, when it was written for one. */
  company?: string;
}

export interface ResumeMeta {
  id: string;
  filename: string;
  mime: string;
  size: number;
}

export interface Bootstrap {
  user: { email: string; name: string; plan: "free" | "pro" };
  profile: Profile;
  answers: SavedAnswer[];
  resume: ResumeMeta | null;
  ai: { enabled: boolean; draftsLeft: number | null };
}

export interface DraftQuestion {
  id: string;
  label: string;
  kind: "text" | "choice";
  options?: string[];
  maxLength?: number;
}

export interface DraftRequest {
  job: { title?: string; company?: string; description?: string; url?: string };
  questions: DraftQuestion[];
}

export interface Draft {
  id: string;
  /** Empty when the model declined to answer. */
  answer: string;
  /** True when the answer is backed by profile facts; false means "ask the user". */
  grounded: boolean;
  note?: string;
}

export interface DraftResponse {
  drafts: Draft[];
  draftsLeft: number | null;
  /** The drafts are still being written: ask again with this ticket (GET /api/ext/draft?id=…). */
  pending?: string;
  /** What wrote them: "mock", "anthropic", or the gateway and model ("openrouter:google/gemma-…"). */
  via?: string;
}

export interface FillStats {
  total: number;
  filled: number;
  kept: number;
  needsYou: number;
  suggested: number;
  unanswered: number;
  failed: number;
}

export interface LogApplicationRequest {
  url: string;
  title: string;
  company: string;
  location?: string;
  ats: string;
  status: "saved" | "applied";
  stats?: FillStats;
}

export interface SaveAnswersRequest {
  company?: string;
  items: Array<{ question: string; answer: string; kind: "text" | "choice"; source: "user" | "ai_accepted" }>;
}

export const APPLICATION_STATUSES = ["saved", "applied", "interviewing", "offer", "rejected"] as const;
export type ApplicationStatus = (typeof APPLICATION_STATUSES)[number];
