import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { queueTop, runAction, updateAutopilot } from "@/app/actions";
import { AutopilotControl } from "@/components/client";
import { Empty, ago } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";

export const metadata = { title: "Autopilot" };

const STATE: Record<string, { label: string; cls: string }> = {
  queued: { label: "Queued", cls: "chip-slate" }, running: { label: "Working…", cls: "chip-rust" }, submitted: { label: "Submitted", cls: "chip-moss" },
  ready: { label: "Filled — waiting for you to submit", cls: "chip-amber" }, needs_you: { label: "Needs you", cls: "chip-amber" },
  failed: { label: "Could not complete", cls: "chip-rust" }, skipped: { label: "Skipped", cls: "" },
};

interface Receipt { stats?: { filled: number; kept: number; needsYou: number; unanswered: number; suggested: number; failed: number }; items?: Array<{ label: string; status: string; value?: string; source?: string; reason?: string }> }

export default async function Autopilot() {
  const user = await requireUser();
  const db = await getDb();
  const runs = await db.select().from(schema.autopilotRuns).where(eq(schema.autopilotRuns.userId, user.id)).orderBy(desc(schema.autopilotRuns.updatedAt)).limit(100);
  const queued = runs.filter((r) => r.state === "queued").length;
  const s = user.autopilot;

  return (
    <div className="space-y-8">
      <div>
        <h1 className="display text-4xl">Autopilot</h1>
        <p className="mt-2 max-w-2xl text-mute">Works through your queue in this browser: opens each application, fills it from your profile, drafts short answers, and — if you allow it — submits. Whatever it cannot finish waits for you in an open tab, already filled.</p>
      </div>

      <section className="card flex flex-wrap items-center justify-between gap-4 p-6">
        <AutopilotControl queued={queued} />
        <div className="flex flex-wrap gap-2">
          <form action={queueTop}><input type="hidden" name="n" value="5" /><button className="btn btn-sm">Queue my 5 best matches</button></form>
          <form action={queueTop}><input type="hidden" name="n" value="3" /><input type="hidden" name="practice" value="1" /><button className="btn btn-sm" data-testid="queue-practice">Queue the practice postings</button></form>
        </div>
      </section>

      <section className="grid gap-6 lg:grid-cols-[1fr_1.4fr]">
        <form action={updateAutopilot} className="card space-y-5 p-6">
          <h2 className="font-display text-2xl">Rules</h2>
          <fieldset className="space-y-2">
            <legend className="label">When an application is completely filled</legend>
            <label className="flex gap-3 rounded-xl border border-line p-3"><input type="radio" name="mode" value="review" defaultChecked={s.mode === "review"} className="mt-1" /><span><span className="font-semibold">Leave it for me to submit</span><span className="block text-sm text-mute">Autopilot fills and moves on. You read each one and press Submit.</span></span></label>
            <label className="flex gap-3 rounded-xl border border-line p-3"><input type="radio" name="mode" value="auto" defaultChecked={s.mode === "auto"} className="mt-1" /><span><span className="font-semibold">Submit it for me</span><span className="block text-sm text-mute">Only when no required question is unanswered and nothing failed. You get a receipt for each.</span></span></label>
          </fieldset>
          <label className="block"><span className="label">Applications per day, at most</span><input className="input !w-28" type="number" name="dailyCap" min={1} max={40} defaultValue={s.dailyCap} /></label>
          <label className="flex gap-3"><input type="checkbox" name="autoDraft" defaultChecked={s.autoDraft} className="mt-1" /><span><span className="font-semibold">Insert drafted answers without my review</span><span className="block text-sm text-mute">Only drafts built entirely from your profile. Questions it cannot ground are left for you.</span></span></label>
          <label className="flex gap-3"><input type="checkbox" name="acceptConsent" defaultChecked={s.acceptConsent} className="mt-1" /><span><span className="font-semibold">Tick privacy-notice and “information is accurate” acknowledgements for me</span><span className="block text-sm text-mute">Applies to Autopilot runs only; to allow it everywhere, set it under Profile → Standing answers. Non-competes, criminal history and other questions of fact are never answered for you.</span></span></label>
          <button className="btn btn-dark">Save rules</button>
          <p className="text-xs text-mute">Autopilot never solves CAPTCHAs, creates employer accounts, or touches LinkedIn or Indeed. It pauses and hands you the tab instead.</p>
        </form>

        <div>
          <h2 className="font-display text-2xl">Queue and history</h2>
          <div className="mt-4 space-y-3">
            {!runs.length ? <Empty title="Nothing queued yet.">Queue roles from <Link className="underline" href="/app/jobs">your feed</Link>, or try the practice postings above to watch a full run safely.</Empty> : runs.map((r) => {
              const receipt = r.receipt as Receipt | null;
              return (
                <div key={r.id} className="card p-4" data-run={r.jobId} data-state={r.state}>
                  <div className="flex flex-wrap items-start justify-between gap-3">
                    <div className="min-w-0"><p className="font-semibold">{r.title}</p><p className="text-sm text-mute">{r.company} · updated {ago(r.updatedAt)}</p></div>
                    <span className={`chip ${STATE[r.state].cls}`}>{STATE[r.state].label}</span>
                  </div>
                  {r.reason ? <p className="mt-2 text-sm text-mute">{r.reason}</p> : null}
                  {receipt?.stats ? (
                    <details className="mt-2 text-sm">
                      <summary className="cursor-pointer text-mute">Receipt: {receipt.stats.filled + receipt.stats.kept} filled · {receipt.stats.needsYou} needed you · {receipt.stats.unanswered + receipt.stats.suggested} unanswered · {receipt.stats.failed} failed</summary>
                      <ul className="mt-2 max-h-64 space-y-1 overflow-auto rounded-lg bg-sand p-3 text-xs">
                        {(receipt.items ?? []).map((i, n) => <li key={n}><span className="font-semibold">{i.label.slice(0, 90)}</span> — {i.status === "filled" || i.status === "kept" ? `${(i.value ?? "").slice(0, 120)}${i.source ? ` (${i.source})` : ""}` : `${i.status.replace("_", " ")}${i.reason ? `: ${i.reason}` : ""}`}</li>)}
                      </ul>
                    </details>
                  ) : null}
                  <div className="mt-3 flex gap-2">
                    <a className="btn btn-sm" href={r.url} target="_blank" rel="noreferrer">Open application</a>
                    {r.state !== "queued" && r.state !== "running" && r.state !== "submitted" ? <form action={runAction}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="do" value="retry" /><button className="btn btn-sm">Try again</button></form> : null}
                    {r.state !== "running" ? <form action={runAction}><input type="hidden" name="id" value={r.id} /><input type="hidden" name="do" value="remove" /><button className="btn btn-ghost btn-sm">Remove</button></form> : null}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      </section>
    </div>
  );
}
