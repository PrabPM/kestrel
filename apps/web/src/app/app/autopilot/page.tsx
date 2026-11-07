import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { queueTop, runAction, updateAutopilot } from "@/app/actions";
import { AutopilotControl } from "@/components/client";
import { Empty, ago } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { agentFor } from "@/lib/agent/harness";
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
  const agent = agentFor(user);
  const agentOn = !("error" in agent);
  const agentModel = agentOn ? `${agent.preset}: ${agent.provider.model}` : "";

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
            <input type="hidden" name="mode" value="auto" /><div className="rounded-xl border border-line p-3"><span className="font-semibold">Submit it for me</span><span className="block text-sm text-mute">Only when no required question is unanswered and nothing failed. You get a receipt for each.</span></div>
          </fieldset>
          <fieldset className="space-y-2 rounded-xl border border-line p-3">
            <legend className="label px-1">Schedule</legend>
            <label className="flex gap-3"><input type="checkbox" name="scheduleEnabled" defaultChecked={s.schedule.enabled} className="mt-1" data-testid="schedule-enabled" /><span><span className="font-semibold">Run every day by itself</span><span className="block text-sm text-mute">At the time below, Autopilot queues your best new matches and starts. Your browser needs to be open; if it is closed then, the run starts when you next open it that day.</span></span></label>
            <div className="flex flex-wrap items-center gap-3 pl-7 text-sm">
              <label className="flex items-center gap-2">At <input className="input !w-28" type="time" name="scheduleTime" defaultValue={s.schedule.time} /></label>
              <label className="flex items-center gap-2">queue up to <input className="input !w-20" type="number" name="scheduleCount" min={1} max={25} defaultValue={s.schedule.count} /> new matches</label>
            </div>
            {s.schedule.lastRunOn ? <p className="pl-7 text-xs text-mute">Last scheduled run: {s.schedule.lastRunOn}</p> : null}
          </fieldset>
          <label className="block"><span className="label">Applications per day, at most</span><input className="input !w-28" type="number" name="dailyCap" min={1} max={40} defaultValue={s.dailyCap} /></label>
          {agentOn ? <label className="flex gap-3"><input type="checkbox" name="agent" defaultChecked={s.agent} className="mt-1" data-testid="agent-enabled" /><span><span className="font-semibold">Let the AI agent finish what the profile does not settle ({agentModel})</span><span className="block text-sm text-mute">It reads each open question, looks things up in your resume, story bank and past answers, and fills or leaves each one. It never answers eligibility, demographic or legal questions, never states a figure that is not in your record, and never presses Submit. <a className="underline" href="/app/agent">Try it on a sample application</a>.</span></span></label> : null}
          <fieldset className="space-y-2 rounded-xl border border-line p-3" data-testid="guard">
            <legend className="px-1 font-semibold">Reputation rules</legend>
            <p className="text-sm text-mute">So employers never see a bot. Autopilot skips a posting, and says why, when it would break one of these.</p>
            <label className="block text-sm">At most <input className="input !inline-block !w-16 !py-0.5 text-center" type="number" name="perCompany" min={0} max={50} defaultValue={s.guard.perCompany} /> applications to one employer every <input className="input !inline-block !w-16 !py-0.5 text-center" type="number" name="companyDays" min={1} max={365} defaultValue={s.guard.companyDays} /> days <span className="text-mute">(0 = no limit)</span></label>
            <label className="block text-sm">Never the same role at the same employer again within <input className="input !inline-block !w-16 !py-0.5 text-center" type="number" name="reapplyDays" min={0} max={730} defaultValue={s.guard.reapplyDays} /> days</label>
            <label className="block text-sm">Skip postings with a fit score under <input className="input !inline-block !w-16 !py-0.5 text-center" type="number" name="minFit" min={0} max={100} defaultValue={s.guard.minFit} /> <span className="text-mute">(0 = off; practice postings are exempt)</span></label>
          </fieldset>
          <label className="flex gap-3"><input type="checkbox" name="autoDraft" defaultChecked={s.autoDraft} className="mt-1" /><span><span className="font-semibold">Insert drafted answers without my review</span><span className="block text-sm text-mute">Only drafts built entirely from your profile. Questions it cannot ground are left for you.</span></span></label>
          <label className="flex gap-3"><input type="checkbox" name="acceptConsent" defaultChecked={s.acceptConsent} className="mt-1" /><span><span className="font-semibold">Tick privacy-notice and “information is accurate” acknowledgements for me</span><span className="block text-sm text-mute">Applies to Autopilot runs only; to allow it everywhere, set it under Profile → Standing answers. Non-competes, criminal history and other questions of fact are never answered for you.</span></span></label>
          <button className="btn btn-dark">Save rules</button>
          <p className="text-xs text-mute">Autopilot never solves CAPTCHAs or touches LinkedIn or Indeed, and creates employer-site accounts only if you allow it under Profile → Employer-site accounts. Otherwise it pauses and hands you the tab.</p>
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
