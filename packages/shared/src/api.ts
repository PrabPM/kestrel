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

// ---- the application agent (POST /api/ext/agent) ------------------------------------------------------

/** One control on the page, as the agent sees it. `uid` is the extension's handle on it. */
export interface AgentField {
  uid: string;
  label: string;
  kind: string;
  required: boolean;
  /** What the built-in filler did with it: filled, kept, unanswered, suggested, needs_you, failed. */
  status: string;
  value?: string;
  options?: string[];
  maxLength?: number | null;
  section?: string;
  /** Why it was left ("Not in your profile yet", the form's own error…). */
  reason?: string;
  /** Eligibility, demographics, legal: never the agent's to answer. */
  sensitive?: boolean;
  /** A plain acknowledgement ("I have read the privacy notice"). */
  consent?: boolean;
}

export interface AgentObservation {
  url: string;
  /** The form's own step name ("My Experience"), when it has steps. */
  step?: string | null;
  /** What the form says is wrong, word for word. */
  errors?: string;
  fields: AgentField[];
}

export interface AgentActionResult { id: string; ok: boolean; shown?: string; reason?: string }

export interface AgentStepRequest {
  /** Continue a session; left out, a new one starts. */
  session?: string;
  /** aliases: other names the employer goes by (the queue's, the page's legal name); answers saved under them are its own. */
  job: { title?: string; company?: string; aliases?: string[]; description?: string; url?: string };
  observation: AgentObservation;
  /** What happened to the last step's actions. */
  results?: AgentActionResult[];
  /** The candidate allows plain acknowledgements to be ticked (Autopilot rules). */
  allowConsent?: boolean;
  /** Which application this is (Autopilot's run, or the page): its pages count once against a plan's allowance. */
  application?: string;
}

export type AgentAction =
  | { id: string; tool: "fill"; uid: string; value: string }
  | { id: string; tool: "check"; uid: string; checked: boolean }
  | { id: string; tool: "leave"; uid: string; reason: string };

export interface AgentStepResponse {
  session: string;
  actions: AgentAction[];
  /** Nothing more for the agent to do on this page. */
  done: boolean;
  summary?: string;
  /** Still thinking: ask again with GET /api/ext/agent?id=… */
  pending?: string;
  /** "anthropic:claude-haiku-5-5", "deepseek:deepseek-flash"… */
  model?: string;
  turns?: number;
  usage?: { input: number; output: number };
}
