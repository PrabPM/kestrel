import { desc, eq } from "drizzle-orm";
import { deleteAnswer, saveAnswer } from "@/app/actions";
import { Empty, ago } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";

export const metadata = { title: "Saved answers" };

export default async function Answers() {
  const user = await requireUser();
  const db = await getDb();
  const rows = await db.select().from(schema.answers).where(eq(schema.answers.userId, user.id)).orderBy(desc(schema.answers.updatedAt));
  return (
    <div className="max-w-3xl">
      <h1 className="display text-4xl">Saved answers</h1>
      <p className="mt-2 text-mute">What you have told employers before. When a new form asks the same thing in different words, Kestrel fills short factual answers and offers longer ones for review. Work-authorization and self-identification answers are not kept here — they live in your profile and are only ever set by you.</p>

      <form action={saveAnswer} className="card mt-6 space-y-3 p-5">
        <p className="font-semibold">Add an answer</p>
        <input className="input" name="question" placeholder="The question, as an employer would ask it" required />
        <textarea className="input min-h-24" name="answer" placeholder="Your answer" required />
        <button className="btn btn-dark btn-sm">Save answer</button>
      </form>

      <div className="mt-6 space-y-3">
        {!rows.length ? <Empty title="Nothing saved yet.">Answers are saved automatically when you submit an application with the extension.</Empty> : rows.map((a) => (
          <details key={a.id} className="card group p-5">
            <summary className="flex cursor-pointer list-none items-start justify-between gap-4">
              <div className="min-w-0"><p className="font-semibold">{a.question}</p><p className="mt-1 line-clamp-2 text-sm text-mute group-open:hidden">{a.answer}</p></div>
              <span className="chip shrink-0">{a.source === "ai_accepted" ? "Draft you accepted" : "Yours"} · {ago(a.updatedAt)}</span>
            </summary>
            <form action={saveAnswer} className="mt-4 space-y-3">
              <input type="hidden" name="id" value={a.id} />
              <input className="input" name="question" defaultValue={a.question} />
              <textarea className="input min-h-28" name="answer" defaultValue={a.answer} />
              <div className="flex gap-2"><button className="btn btn-dark btn-sm">Save changes</button><button className="btn btn-ghost btn-sm" formAction={deleteAnswer}>Delete</button></div>
            </form>
          </details>
        ))}
      </div>
    </div>
  );
}
