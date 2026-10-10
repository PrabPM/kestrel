import type { DraftRequest, DraftResponse } from "@kestrel/shared";
import { ext, HttpError } from "@/lib/ext";
import { LlmError } from "@/lib/llm";
import { draftAnswers } from "@/lib/llm/tasks";
import { remaining, spend } from "@/lib/plans";

export const POST = ext(async (user, req): Promise<DraftResponse> => {
  const body = (await req.json()) as DraftRequest;
  const questions = (body.questions ?? []).slice(0, 25).filter((q) => q && typeof q.label === "string" && q.label.trim());
  if (!questions.length) throw new HttpError(400, "No questions to draft");
  const left = await remaining(user, "draft");
  if (left !== null && left <= 0) throw new HttpError(402, "You have used this week's free drafts. Upgrade to Pro for unlimited drafts.");
  try {
    const drafts = await draftAnswers(questions, user.profile, body.job ?? {});
    const used = drafts.filter((d) => d.grounded).length;
    if (used) await spend(user, "draft", used); // only answers we actually produced count
    return { drafts, draftsLeft: left === null ? null : Math.max(0, left - used) };
  } catch (e) {
    if (e instanceof LlmError) throw new HttpError(502, e.message);
    throw e;
  }
});
