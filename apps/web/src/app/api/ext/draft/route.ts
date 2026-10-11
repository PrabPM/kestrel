import { createHash, randomUUID } from "node:crypto";
import type { DraftRequest, DraftResponse } from "@kestrel/shared";
import { ext, HttpError } from "@/lib/ext";
import { LlmError, answeredBy, backendFor } from "@/lib/llm";
import { draftContextFor } from "@/lib/llm/context";
import { draftAnswers } from "@/lib/llm/tasks";
import { remaining, spend } from "@/lib/plans";

/**
 * Drafts answers to a form's open questions.
 *
 * With a model behind it this takes anything from two seconds to a minute (the free ones are slow when
 * busy), which is longer than a browser extension's worker may hold one request. So the work is started
 * here and carries on in the background: the reply is the drafts if they are ready within a moment,
 * otherwise a ticket ({ pending }) that the extension asks about again (GET ?id=…) until they are.
 *
 * Tickets are kept in this process's memory. That is right for one server; behind several instances
 * they belong in the database.
 */
interface Ticket { userId: string; at: number; done?: DraftResponse; error?: string }
const tickets = new Map<string, Ticket>();
/** The same questions for the same posting within the hour get the same drafts: a form is often filled twice, and free models are rationed. */
const recent = new Map<string, { at: number; out: DraftResponse }>();
const HOUR = 3600_000;
const sweep = () => {
  const now = Date.now();
  for (const [k, t] of tickets) if (now - t.at > 15 * 60_000) tickets.delete(k);
  for (const [k, r] of recent) if (now - r.at > HOUR) recent.delete(k);
};

export const POST = ext(async (user, req): Promise<DraftResponse> => {
  const body = (await req.json()) as DraftRequest;
  const questions = (body.questions ?? []).slice(0, 25).filter((q) => q && typeof q.label === "string" && q.label.trim());
  if (!questions.length) throw new HttpError(400, "No questions to draft");
  const left = await remaining(user, "draft");
  if (left !== null && left <= 0) throw new HttpError(402, "You have used this week's free drafts. Upgrade to Pro for unlimited drafts.");
  sweep();
  // Whose model: the owner's free allowance is the owner's alone (see backendFor).
  const backend = backendFor(user.email);
  const key = createHash("sha256").update(JSON.stringify([user.id, body.job?.url ?? body.job?.title ?? "", questions.map((q) => [q.label, q.kind, q.options ?? []])])).digest("hex");
  const cached = recent.get(key);
  // Ids are the page's own and change on every load: the cached drafts are handed back under the ids asked for now.
  if (cached && cached.out.drafts.length === questions.length) return { ...cached.out, drafts: cached.out.drafts.map((d, i) => ({ ...d, id: questions[i].id })) };

  const work = (async (): Promise<DraftResponse> => {
    const drafts = await draftAnswers(questions, user.profile, body.job ?? {}, backend.provider === "mock" ? {} : { ...(await draftContextFor(user.id)), backend });
    const used = drafts.filter((d) => d.grounded).length;
    if (used) await spend(user, "draft", used); // only answers we actually produced count
    // In the order the questions came in, so that a cached copy can be re-keyed.
    const ordered = questions.map((q) => drafts.find((d) => d.id === q.id) ?? { id: q.id, answer: "", grounded: false });
    const out: DraftResponse = { drafts: ordered, draftsLeft: left === null ? null : Math.max(0, left - used), via: backend.provider === "gateway" ? answeredBy() : backend.provider };
    recent.set(key, { at: Date.now(), out });
    return out;
  })();

  if (backend.provider === "mock") return work;
  const id = randomUUID();
  const ticket: Ticket = { userId: user.id, at: Date.now() };
  tickets.set(id, ticket);
  work.then((out) => { ticket.done = out; }, (e) => { ticket.error = e instanceof LlmError ? e.message : "Drafting failed"; if (!(e instanceof LlmError)) console.error("[drafts]", e); });
  // Quick models answer before the first poll would have been sent.
  const quick = await Promise.race([work.catch(() => null), new Promise<null>((r) => setTimeout(() => r(null), 1500))]);
  if (quick) { tickets.delete(id); return quick; }
  if (ticket.error) { tickets.delete(id); throw new HttpError(502, ticket.error); }
  return { drafts: [], draftsLeft: left, pending: id };
});

/** Are the drafts ready? */
export const GET = ext(async (user, req): Promise<DraftResponse> => {
  const id = new URL(req.url).searchParams.get("id") ?? "";
  const ticket = tickets.get(id);
  if (!ticket || ticket.userId !== user.id) throw new HttpError(404, "No such draft request. Ask again.");
  if (ticket.error) { tickets.delete(id); throw new HttpError(502, ticket.error); }
  if (!ticket.done) return { drafts: [], draftsLeft: null, pending: id };
  tickets.delete(id);
  return ticket.done;
});
