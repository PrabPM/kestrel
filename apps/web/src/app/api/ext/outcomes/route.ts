import { ext, HttpError } from "@/lib/ext";
import { KINDS, recordOutcomes, refsFor, type OutcomeEvent } from "@/lib/outcomes";

/** The applications an email could be about, for the extension to match the candidate's mail against in their browser. */
export const GET = ext(async (user) => ({ refs: await refsFor(user.id) }));

/** Verdicts the extension reached on the candidate's Gmail. No message content: the kind, the rule, the application, the sender's domain. */
export const POST = ext(async (user, req) => {
  const body = (await req.json()) as { events?: OutcomeEvent[] };
  const events = (body.events ?? []).slice(0, 500).filter((e) => e && KINDS.includes(e.kind) && typeof e.key === "string" && Number.isFinite(e.receivedAt));
  if (!events.length && body.events?.length) throw new HttpError(400, "No valid events");
  // Whatever an extension sends, only a domain is kept as the sender, and no subject.
  return recordOutcomes(user.id, "gmail", events.map((e) => ({ ...e, sender: String(e.sender ?? "").replace(/^.*@/, "").replace(/[^a-z0-9.-]/gi, "").slice(0, 100), subject: undefined })));
});
