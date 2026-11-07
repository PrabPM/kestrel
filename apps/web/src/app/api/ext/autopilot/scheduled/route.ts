import { eq } from "drizzle-orm";
import { getDb, schema } from "@/lib/db";
import { ext } from "@/lib/ext";
import { queueBest, scheduleDue } from "@/lib/autopilot";

/**
 * Asked by the extension every few minutes, with the browser's local date and time. Once a day, at or
 * after the candidate's chosen time, it queues their best new matches and tells the extension to start.
 */
export const POST = ext(async (user, req) => {
  const body = (await req.json().catch(() => ({}))) as { today?: string; now?: string };
  const s = user.autopilot.schedule;
  const db = await getDb();
  // Asked for from the command line or an assistant: start now, with what is already queued.
  if (s.startRequested) {
    await db.update(schema.users).set({ autopilot: { ...user.autopilot, schedule: { ...s, startRequested: false } } }).where(eq(schema.users.id, user.id));
    return { due: true, queued: 0 };
  }
  if (!scheduleDue(s, body.today ?? "", body.now ?? "")) return { due: false, queued: 0 };
  // Marked first, so two browsers asking at the same minute do not both run it.
  await db.update(schema.users).set({ autopilot: { ...user.autopilot, schedule: { ...s, lastRunOn: body.today } } }).where(eq(schema.users.id, user.id));
  const queued = await queueBest(user, s.count);
  return { due: true, queued };
});
