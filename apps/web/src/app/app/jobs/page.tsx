import Link from "next/link";
import { ExternalLink, MapPin } from "lucide-react";
import { findEmployers, queueJob, rateWithAi, refreshJobs, resetTaste, saveJob } from "@/app/actions";
import { BoardStatus, Pending } from "@/components/client";
import { RateJob } from "@/components/rate";
import { Empty, FitBadge, ago } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { lastIngestAt } from "@/lib/jobs/ingest";
import { raterFor } from "@/lib/jobs/rate";
import { FAMILIES, LEVEL_LABELS, OTHER, familyById } from "@/lib/jobs/roles";
import { familiesOf, feed, tasteOf, type ScoredJob } from "@/lib/queries";
import { profileCompleteness } from "@kestrel/shared";

export const metadata = { title: "Roles" };
const PAGE = 30;

function JobCard({ s }: { s: ScoredJob }) {
  const { job, fit, pre } = s;
  const practice = job.source === "practice";
  return (
    <li className="card p-5" data-job={job.id}>
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <Link href={`/app/jobs/${encodeURIComponent(job.id)}`} className="font-display text-xl leading-snug hover:underline">{job.title}</Link>
          <p className="mt-0.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-sm text-mute">
            <span className="font-semibold text-ink">{job.company}</span>
            {job.location ? <span className="inline-flex items-center gap-1"><MapPin className="size-3.5" />{job.location}</span> : null}
            {job.compensation ? <span>{job.compensation}</span> : null}
          </p>
        </div>
        <FitBadge band={fit.band} score={fit.score} />
      </div>
      <div className="mt-3 flex flex-wrap gap-1.5">
        <span className="chip chip-ink">{familyById(job.family)?.short ?? job.family}</span>
        <span className="chip">{LEVEL_LABELS[job.level]}</span>
        {job.remote ? <span className="chip">Remote</span> : null}
        {practice ? <span className="chip chip-rust">Practice posting</span> : <span className="chip chip-moss" title="Still listed on the employer's own board at the last refresh">On employer board {ago(job.lastSeenAt)}</span>}
        {job.postedAt && !practice ? <span className="chip">Posted {ago(job.postedAt)}</span> : null}
        {pre.sig.sponsors ? <span className="chip chip-moss">Mentions sponsorship</span> : null}
        {pre.sig.mba ? <span className="chip chip-slate">Mentions MBA</span> : null}
        {fit.ai ? <span className="chip chip-slate" data-testid="ai-rating" title={fit.ai.reason}>AI rated {fit.ai.score}</span> : null}
      </div>
      {fit.flags.length ? <p className="mt-3 rounded-lg bg-amber-soft px-3 py-2 text-sm text-amber">{fit.flags.join(" · ")}</p> : null}
      {fit.reasons.length ? <p className="mt-3 text-sm text-mute">{fit.reasons.slice(0, 2).join(" · ")}</p> : null}
      {fit.matched.length ? <p className="mt-1 text-xs text-mute"><span className="font-semibold text-ink">Overlap:</span> {fit.matched.slice(0, 8).join(", ")}</p> : null}
      <div className="mt-4 flex flex-wrap items-center gap-2">
        {s.state === "applied" ? <span className="chip chip-moss">Applied</span> : s.state === "queued" ? <span className="chip chip-slate">In Autopilot queue</span> : (
          <form action={queueJob}><input type="hidden" name="jobId" value={job.id} /><button className="btn btn-primary btn-sm" data-testid="queue-job">Queue for Autopilot</button></form>
        )}
        <a href={job.applyUrl} target="_blank" rel="noreferrer" className="btn btn-sm">Open application <ExternalLink className="size-3.5" /></a>
        {!s.state ? <form action={saveJob}><input type="hidden" name="jobId" value={job.id} /><button className="btn btn-ghost btn-sm">Save</button></form> : s.state === "saved" ? <span className="chip">Saved</span> : null}
        <Link href={`/app/jobs/${encodeURIComponent(job.id)}`} className="btn btn-ghost btn-sm">Fit details &amp; tailoring</Link>
        <span className="ml-auto"><RateJob jobId={job.id} vote={s.vote} /></span>
      </div>
    </li>
  );
}

export default async function Jobs({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const filters = { family: sp.family || undefined, q: sp.q || undefined, remote: sp.remote === "1", open: sp.open === "1", fresh: sp.fresh === "1", band: (sp.band === "strong" || sp.band === "good" ? sp.band : undefined) as "strong" | "good" | undefined };
  const [{ jobs, total }, refreshed, taste] = await Promise.all([feed(user, filters), lastIngestAt(), tasteOf(user.id)]);
  const page = Math.max(1, Number(sp.page) || 1);
  const shown = jobs.slice(0, page * PAGE);
  const mine = familiesOf(user);
  const complete = profileCompleteness(user.profile);
  const qs = (extra: Record<string, string>) => new URLSearchParams({ ...Object.fromEntries(Object.entries(sp).filter(([, v]) => v)) as Record<string, string>, ...extra }).toString();

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="display text-4xl">{sp.welcome ? `Here is where to start, ${user.profile.basics.firstName || "there"}.` : "Roles for you"}</h1>
          <p className="mt-2 text-sm text-mute">
            {total} open {total === 1 ? "role" : "roles"} {user.families.length ? `across your ${mine.length} role ${mine.length === 1 ? "family" : "families"}` : "across every role family"}
            {refreshed ? ` · employer boards last read ${ago(refreshed)}` : " · employer boards have not been read yet"}
          </p>
          <BoardStatus />
          {taste.votes.size ? (
            <form action={resetTaste} className="mt-1 text-xs text-mute">
              Ranking is tuned by your {taste.votes.size} rating{taste.votes.size === 1 ? "" : "s"} and your applications. <button className="underline" data-testid="reset-taste">Forget my ratings</button>
            </form>
          ) : <p className="mt-1 text-xs text-mute">Rate roles “More like this” or “Not for me” and the ranking learns what you want.</p>}
        </div>
        <div className="flex flex-wrap gap-2">
          <form action={refreshJobs}><Pending busy="Starting…" className="btn">Refresh from employer boards</Pending></form>
          <form action={findEmployers}><Pending busy="Starting…" className="btn btn-ghost">Find more employers</Pending></form>
          {raterFor(user) ? <form action={rateWithAi}><Pending busy="Starting…" className="btn btn-ghost">Rate with AI</Pending></form> : null}
        </div>
      </div>

      {complete.score < 0.75 ? (
        <p className="mt-5 rounded-xl border border-line bg-white px-4 py-3 text-sm">
          Your profile is missing <span className="font-semibold">{complete.missing.slice(0, 4).join(", ")}</span>, so fit scores and autofill will be thinner than they could be. <Link className="font-semibold underline" href="/app/profile">Complete your profile</Link>
        </p>
      ) : null}

      <form className="mt-6 flex flex-wrap items-center gap-2" method="get">
        <input className="input !w-56" name="q" defaultValue={sp.q} placeholder="Title, company or city" />
        <select className="input !w-auto" name="family" defaultValue={sp.family ?? ""}>
          <option value="">{user.families.length ? "All my role families" : "All role families"}</option>
          {[...FAMILIES, OTHER].map((f) => <option key={f.id} value={f.id}>{f.label}</option>)}
        </select>
        <select className="input !w-auto" name="band" defaultValue={sp.band ?? ""}>
          <option value="">Any fit</option><option value="good">Good fit or better</option><option value="strong">Strong fit only</option>
        </select>
        {([["remote", "Remote"], ["fresh", "Posted this week"], ["open", "Hide no-sponsorship / clearance"]] as const).map(([k, l]) => (
          <label key={k} className="chip cursor-pointer !py-1.5"><input type="checkbox" name={k} value="1" defaultChecked={sp[k] === "1"} /> {l}</label>
        ))}
        <button className="btn btn-dark btn-sm">Apply filters</button>
        {Object.values(sp).some(Boolean) ? <Link href="/app/jobs" className="btn btn-ghost btn-sm">Clear</Link> : null}
      </form>

      <div className="mt-6">
        {!jobs.length && !refreshed ? (
          <Empty title="Your feed is empty because no employer boards have been read yet.">
            <p>Kestrel reads openings directly from employers' own boards on Workday, iCIMS, Greenhouse, Oracle and the other applicant systems, every employer it can find on each. The first read takes a while; this page shows its progress.</p>
            <form action={refreshJobs} className="mt-4"><Pending busy="Starting…" className="btn btn-primary">Load live roles</Pending></form>
          </Empty>
        ) : !jobs.length ? (
          <Empty title="Nothing matches these filters."><Link href="/app/jobs" className="underline">Clear filters</Link></Empty>
        ) : (
          <>
            <ul className="space-y-3">{shown.map((s) => <JobCard key={s.job.id} s={s} />)}</ul>
            {shown.length < jobs.length ? <div className="mt-6 text-center"><Link href={`/app/jobs?${qs({ page: String(page + 1) })}`} scroll={false} className="btn">Show more ({jobs.length - shown.length} left)</Link></div> : null}
          </>
        )}
      </div>
    </div>
  );
}
