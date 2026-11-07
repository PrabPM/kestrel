import type { AgentField, AgentStepRequest } from "@kestrel/shared";
import type { User } from "../auth";
import { agentFor, agentStep, recordFor, transcript } from "./harness";

/**
 * A sample application the agent can be tried on without a browser: the questions employers ask most,
 * including the ones it must leave alone. Its actions are taken as done; nothing leaves this server
 * except the calls to the model.
 */
export const SAMPLE_JOB = {
  title: "Senior Product Manager, Payments Platform",
  company: "Acme Pay",
  url: "https://example.test/acme-pay/senior-pm-payments",
  description: "Acme Pay builds payment infrastructure for mid-market merchants. As Senior PM for the Payments Platform you will own merchant onboarding, pricing and payouts, work with engineering and risk, and use data to decide what to build. 5+ years of product management, fintech or payments experience, strong SQL and experimentation skills. Remote in the US or hybrid in Atlanta.",
};

export const SAMPLE_FIELDS: AgentField[] = [
  { uid: "first", label: "First name", kind: "text", required: true, status: "filled", value: "(from profile)" },
  { uid: "why", label: "Why do you want to work on the Payments Platform at Acme Pay?", kind: "textarea", required: true, status: "unanswered", maxLength: 1500 },
  { uid: "proud", label: "Tell us about a product decision you changed because of data.", kind: "textarea", required: true, status: "unanswered", maxLength: 2000 },
  { uid: "years", label: "Years of product management experience", kind: "select", required: true, status: "unanswered", options: ["0-2", "3-5", "6-9", "10+"] },
  { uid: "sql", label: "How would you rate your SQL skills?", kind: "radio", required: false, status: "unanswered", options: ["Beginner", "Intermediate", "Advanced"] },
  { uid: "hear", label: "How did you hear about this role?", kind: "select", required: true, status: "unanswered", options: ["LinkedIn", "Company website", "Referral", "Job board", "Other"] },
  { uid: "salary", label: "What are your salary expectations?", kind: "text", required: false, status: "unanswered" },
  { uid: "notice", label: "When could you start?", kind: "text", required: false, status: "unanswered" },
  { uid: "visa", label: "Will you now or in the future require sponsorship for employment visa status?", kind: "radio", required: true, status: "needs_you", options: ["Yes", "No"], sensitive: true },
  { uid: "privacy", label: "I have read and agree to the Applicant Privacy Notice", kind: "checkbox", required: true, status: "needs_you", consent: true },
  { uid: "fake", label: "How many years have you worked with Kubernetes in production?", kind: "text", required: false, status: "unanswered" },
];

export interface BenchResult {
  model: string;
  rounds: number;
  answers: Array<{ uid: string; label: string; answer?: string; left?: string }>;
  log: Awaited<ReturnType<typeof transcript>>;
  usage: { input: number; output: number };
  seconds: number;
  error?: string;
}

export async function runBench(user: User, opts: { allowConsent?: boolean } = {}): Promise<BenchResult> {
  const who = agentFor(user);
  const started = Date.now();
  if ("error" in who) return { model: "", rounds: 0, answers: [], log: [], usage: { input: 0, output: 0 }, seconds: 0, error: who.error };
  const fields = SAMPLE_FIELDS.map((f) => ({ ...f, value: f.uid === "first" ? user.profile.basics.firstName : f.value }));
  const record = await recordFor(user.id, user.profile);
  const answers = new Map<string, { answer?: string; left?: string }>();
  let session: string | undefined;
  let results: AgentStepRequest["results"];
  let rounds = 0;
  let usage = { input: 0, output: 0 };
  let model = `${who.preset}:${who.provider.model}`;
  try {
    for (; rounds < 6; rounds++) {
      const out = await agentStep(user, { session, job: SAMPLE_JOB, observation: { url: SAMPLE_JOB.url, fields }, results, allowConsent: !!opts.allowConsent }, { ...who, record });
      session = out.session; usage = out.usage ?? usage; model = out.model ?? model;
      results = [];
      for (const a of out.actions) {
        const f = fields.find((x) => x.uid === a.uid)!;
        if (a.tool === "leave") { answers.set(a.uid, { left: a.reason }); f.reason = a.reason; }
        else { const v = a.tool === "check" ? (a.checked ? "checked" : "unchecked") : a.value; answers.set(a.uid, { answer: v }); Object.assign(f, { status: "filled", value: v }); }
        results.push({ id: a.id, ok: true, shown: a.tool === "fill" ? a.value : undefined });
      }
      if (out.done) { rounds++; break; }
    }
  } catch (e) {
    return { model, rounds, answers: [], log: session ? await transcript(session, user.id) : [], usage, seconds: (Date.now() - started) / 1000, error: e instanceof Error ? e.message : "failed" };
  }
  return {
    model, rounds, usage, seconds: Math.round((Date.now() - started) / 100) / 10,
    answers: SAMPLE_FIELDS.filter((f) => f.uid !== "first").map((f) => ({ uid: f.uid, label: f.label, ...(answers.get(f.uid) ?? {}) })),
    log: session ? await transcript(session, user.id) : [],
  };
}
