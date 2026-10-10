import Link from "next/link";
import { desc } from "drizzle-orm";
import { Logo, ago } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";

export const metadata = { title: "Practice employer inbox" };

/** The receiving end of the practice application forms: proof of what a submission actually contained. */
export default async function PracticeInbox() {
  await requireUser();
  const db = await getDb();
  const rows = await db.select().from(schema.practiceSubmissions).orderBy(desc(schema.practiceSubmissions.createdAt)).limit(50);
  return (
    <main className="mx-auto max-w-4xl px-5 py-10">
      <Logo href="/app/jobs" />
      <h1 className="display mt-8 text-4xl">Practice employer inbox</h1>
      <p className="mt-2 max-w-2xl text-mute">Applications received by Acme, the fictional employer behind Kestrel's practice forms. This is what an employer's system would hold after a submission — useful for checking exactly what Autopilot sent.</p>
      <div className="mt-4 flex gap-2"><Link className="btn btn-sm" href="/app/autopilot">Back to Autopilot</Link><a className="btn btn-sm" href="/practice/workday.html">Open a practice form</a></div>
      <div className="mt-8 space-y-3">
        {!rows.length ? <p className="card p-6 text-mute">No practice applications received yet.</p> : rows.map((r) => (
          <details key={r.id} className="card p-5" data-submission={r.jobId}>
            <summary className="cursor-pointer font-semibold">{r.jobId || r.form} <span className="font-normal text-mute">· {r.form} form · received {ago(r.createdAt)} at {r.createdAt.toLocaleTimeString()}</span></summary>
            <pre className="mt-3 max-h-96 overflow-auto rounded-lg bg-ink p-4 text-xs text-[#d7e0ea]">{JSON.stringify(r.payload, null, 2)}</pre>
          </details>
        ))}
      </div>
    </main>
  );
}
