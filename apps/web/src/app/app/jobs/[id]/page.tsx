import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, ExternalLink } from "lucide-react";
import { queueJob } from "@/app/actions";
import { TailorPanel } from "@/components/tailor";
import { FitBadge, ago } from "@/components/ui";
import { RateJob } from "@/components/rate";
import { requireUser } from "@/lib/auth";
import { LEVEL_LABELS, familyById } from "@/lib/jobs/roles";
import { jobById } from "@/lib/queries";

export default async function JobPage({ params }: { params: Promise<{ id: string }> }) {
  const user = await requireUser();
  const hit = await jobById(user, decodeURIComponent((await params).id));
  if (!hit) notFound();
  const { job, fit, pre } = hit;
  return (
    <div className="space-y-6">
      <Link href="/app/jobs" className="inline-flex items-center gap-1.5 text-sm text-mute hover:text-ink"><ArrowLeft className="size-4" /> All roles</Link>
      <header className="card p-6">
        <div className="flex flex-wrap items-start justify-between gap-4">
          <div>
            <h1 className="display text-4xl">{job.title}</h1>
            <p className="mt-2 text-mute"><span className="font-semibold text-ink">{job.company}</span>{job.location ? ` · ${job.location}` : ""}{job.compensation ? ` · ${job.compensation}` : ""}</p>
            <div className="mt-3 flex flex-wrap gap-1.5">
              <span className="chip chip-ink">{familyById(job.family)?.label ?? job.family}</span>
              <span className="chip">{LEVEL_LABELS[job.level]}</span>
              {job.remote ? <span className="chip">Remote</span> : null}
              {job.source === "practice" ? <span className="chip chip-rust">Practice posting</span> : <span className="chip chip-moss">On employer board {ago(job.lastSeenAt)}</span>}
              {pre.sig.minYears ? <span className="chip">{pre.sig.minYears}+ years</span> : null}
            </div>
          </div>
          <div className="flex flex-col items-end gap-2">
            <FitBadge band={fit.band} score={fit.score} />
            <RateJob jobId={job.id} vote={hit.vote} />
            <div className="flex gap-2">
              <form action={queueJob}><input type="hidden" name="jobId" value={job.id} /><button className="btn btn-primary">Queue for Autopilot</button></form>
              <a className="btn" href={job.applyUrl} target="_blank" rel="noreferrer">Open application <ExternalLink className="size-4" /></a>
            </div>
          </div>
        </div>
      </header>

      <section className="grid gap-6 lg:grid-cols-2">
        <div className="card p-6">
          <h2 className="font-display text-2xl">Why this score</h2>
          {fit.flags.length ? <ul className="mt-3 space-y-1.5">{fit.flags.map((f) => <li key={f} className="rounded-lg bg-amber-soft px-3 py-2 text-sm text-amber">{f}</li>)}</ul> : null}
          <ul className="mt-3 list-disc space-y-1 pl-5 text-sm">{fit.reasons.length ? fit.reasons.map((r) => <li key={r}>{r}</li>) : <li>Scored on role family, skills overlap, level and location.</li>}</ul>
          <p className="mt-4 text-xs text-mute">Fit is a guide computed from your profile and the posting text. It is not a prediction of the employer's decision.</p>
        </div>
        <div className="card p-6">
          <h2 className="font-display text-2xl">Skills</h2>
          <p className="label mt-3">In your profile</p>
          <div className="flex flex-wrap gap-1.5">{fit.matched.length ? fit.matched.map((k) => <span key={k} className="chip chip-moss">{k}</span>) : <span className="text-sm text-mute">No overlap found yet — is your work history filled in?</span>}</div>
          <p className="label mt-4">Asked for, not in your profile</p>
          <div className="flex flex-wrap gap-1.5">{fit.missing.length ? fit.missing.map((k) => <span key={k} className="chip chip-amber">{k}</span>) : <span className="text-sm text-mute">None.</span>}</div>
        </div>
      </section>

      <TailorPanel jobId={job.id} experience={user.profile.experience} />

      <section className="card p-6">
        <h2 className="font-display text-2xl">Posting</h2>
        <p className="mt-1 text-xs text-mute">Text from the employer's board. <a className="underline" href={job.url} target="_blank" rel="noreferrer">View the original</a></p>
        <div className="mt-4 max-h-[32rem] overflow-auto whitespace-pre-wrap text-sm leading-relaxed">{job.description || "No description provided."}</div>
      </section>
    </div>
  );
}
