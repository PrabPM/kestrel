import Link from "next/link";
import { requireUser } from "@/lib/auth";
import { isOwner } from "@/lib/llm";
import { STOP_LABEL, reliability, type SiteStats } from "@/lib/reliability";
import { ago } from "@/components/ui";
import { createInbox } from "@/app/actions";
import { GmailReplies } from "@/components/client";
import { forwardingConfirmation, inboxFor, outcomeStats } from "@/lib/outcomes";

/** What to forward: mail from applicant systems, assessment and scheduling tools, and subjects about applications. */
const FILTER = 'from:(myworkday.com OR greenhouse-mail.io OR greenhouse.io OR lever.co OR ashbyhq.com OR icims.com OR smartrecruiters.com OR taleo.net OR oraclecloud.com OR successfactors.com OR jobvite.com OR workablemail.com OR bamboohr.com OR rippling.com OR ultipro.com OR adp.com OR breezy.hr OR recruitee.com OR teamtailor.com OR hackerrank.com OR codility.com OR codesignal.com OR calendly.com OR goodtime.io) OR subject:(application OR interview OR "next steps" OR assessment OR offer OR "verify your email" OR "verification code")';

export const metadata = { title: "Insights" };

const pct = (x: number | null) => (x == null ? "–" : `${Math.round(x * 100)}%`);

function SiteRow({ s }: { s: SiteStats }) {
  return (
    <tr className="border-t border-line" data-site={s.ats}>
      <td className="py-2 pr-3 font-semibold">{s.ats === "all" ? "All sites" : s.ats}</td>
      <td className="py-2 pr-3 text-right">{s.runs}</td>
      <td className="py-2 pr-3 text-right">{s.success}</td>
      <td className="py-2 pr-3 text-right">{s.question}</td>
      <td className="py-2 pr-3 text-right">{s.access}</td>
      <td className="py-2 pr-3 text-right">{s.failure}</td>
      <td className="py-2 pr-3 text-right font-semibold">{pct(s.rate)}</td>
      <td className="py-2 pr-3 text-right">{pct(s.automation)}</td>
      <td className="py-2 text-xs text-mute">{s.stops.slice(0, 3).map(([k, n]) => `${STOP_LABEL[k] ?? k} ×${n}`).join(" · ")}</td>
    </tr>
  );
}

export default async function Insights({ searchParams }: { searchParams: Promise<Record<string, string | undefined>> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const operator = isOwner(user.email);
  const everyone = operator && sp.all === "1";
  const [r, o, box, confirm] = await Promise.all([reliability(everyone ? undefined : [user.id]), outcomeStats(user.id), inboxFor(user.id), forwardingConfirmation(user.id)]);
  const stat = (label: string, value: string, id: string) => <div className="card p-4" data-stat={id}><p className="text-xs uppercase tracking-wide text-mute">{label}</p><p className="mt-1 font-display text-3xl">{value}</p></div>;
  return (
    <div className="space-y-10">
      <div>
        <h1 className="display text-4xl">Insights</h1>
        <p className="mt-2 text-mute">What happened to your applications, and how Autopilot does on each applicant system. Practice postings are not counted.</p>
        {operator ? <p className="mt-1 text-sm"><Link className="underline" href={everyone ? "/app/insights" : "/app/insights?all=1"}>{everyone ? "Show my account only" : "Show every account (operator view)"}</Link></p> : null}
      </div>

      <section data-testid="outcomes">
        <h2 className="font-display text-2xl">What employers said</h2>
        <p className="mt-1 text-sm text-mute">From employers' replies: confirmations, assessments, interviews, offers and rejections, each matched to its application. The tracker moves on its own; a status you set by hand after an email stands.</p>
        <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4">
          {stat("Applied", String(o.applied), "applied")}
          {stat("Interview rate", pct(o.interviewRate), "interview-rate")}
          {stat("Heard back", pct(o.responseRate), "response-rate")}
          {stat("Median days to a reply", o.medianDaysToReply == null ? "–" : String(o.medianDaysToReply), "days")}
        </div>
        <p className="mt-3 text-sm text-mute">{o.interviews} interview{o.interviews === 1 ? "" : "s"} or assessment{o.interviews === 1 ? "" : "s"} · {o.offers} offer{o.offers === 1 ? "" : "s"} · {o.rejections} rejection{o.rejections === 1 ? "" : "s"}{o.byVia.length > 1 ? ` · by how it was sent: ${o.byVia.map((v) => `${v.via === "autopilot" ? "Autopilot" : v.via === "extension" ? "extension, by you" : "added by hand"} ${pct(v.rate)} of ${v.applied}`).join(", ")}` : ""}</p>
        {o.recent.length ? (
          <ul className="mt-3 space-y-1 text-sm" data-testid="outcome-events">
            {o.recent.map((e, i) => <li key={i}><span className={`chip ${e.kind === "interview" || e.kind === "offer" || e.kind === "assessment" ? "chip-moss" : ""}`}>{e.kind}</span> {e.company}{e.title ? ` · ${e.title}` : ""} · {ago(e.at)}{e.subject ? <span className="text-mute"> · “{e.subject.slice(0, 80)}”</span> : null}</li>)}
          </ul>
        ) : null}

        <div className="mt-6 grid gap-4 md:grid-cols-2">
          <div className="card p-4">
            <h3 className="font-semibold">Read replies in Gmail</h3>
            <p className="mt-1 text-sm text-mute">The extension reads your mail in this browser and tells Kestrel only the verdict (interview, rejection…) and which application it was. No email text, subject or address leaves your browser.</p>
            <div className="mt-3"><GmailReplies /></div>
          </div>
          <div className="card p-4" data-testid="forwarding">
            <h3 className="font-semibold">Or forward them (any mailbox, no Gmail access)</h3>
            {!box ? (
              <form action={createInbox} className="mt-2"><p className="text-sm text-mute">Kestrel gives you an address. A filter in your mailbox forwards employers' mail to it. It also carries verification codes, so Kestrel needs no access to your mailbox at all.</p><button className="btn btn-sm mt-2" data-testid="create-inbox">Give me an address</button></form>
            ) : box.address ? (
              <div className="mt-2 space-y-2 text-sm">
                <p>Forward to: <code className="rounded bg-sand px-1" data-testid="inbox-address">{box.address}</code></p>
                <p className="text-mute">In Gmail: Settings → Forwarding and POP/IMAP → Add a forwarding address. Then Settings → Filters → Create a filter with this search, and choose “Forward it to” your address:</p>
                <textarea readOnly className="input h-24 font-mono text-xs" value={FILTER} />
                {confirm ? <p className="chip chip-amber" data-testid="forward-confirm">Gmail asked to confirm forwarding{confirm.code ? `: code ${confirm.code}` : ""}{confirm.link ? <> · <a className="underline" href={confirm.link} target="_blank" rel="noreferrer">confirm</a></> : null}</p> : null}
                <p className="text-xs text-mute">Forwarded mail is kept for three days (long enough to use a code), then deleted. What it said about an application is kept.</p>
              </div>
            ) : <p className="mt-2 text-sm text-mute">Your address is ready ({box.token}), but this server has no inbound mail domain yet: set KESTREL_INBOUND_DOMAIN and KESTREL_INBOUND_SECRET, and point your mail provider's inbound webhook at /api/inbound/email (see docs/mail.md).</p>}
          </div>
        </div>
      </section>

      <section data-testid="reliability">
        <h2 className="font-display text-2xl">Reliability by job site</h2>
        <p className="mt-1 text-sm text-mute">
          <b>Went through</b>: submitted, or filled and held for your review. <b>Question</b>: a required question your record does not settle.
          <b> Site wall</b>: sign-in, CAPTCHA or an emailed code. <b>Failed</b>: Kestrel's own fault, to be fixed. <b>Automation</b> leaves out questions and site walls.
        </p>
        {r.total.runs ? (
          <div className="mt-4 overflow-x-auto">
            <table className="w-full text-sm">
              <thead><tr className="text-left text-xs uppercase tracking-wide text-mute"><th className="py-2 pr-3">Site</th><th className="py-2 pr-3 text-right">Runs</th><th className="py-2 pr-3 text-right">Went through</th><th className="py-2 pr-3 text-right">Question</th><th className="py-2 pr-3 text-right">Site wall</th><th className="py-2 pr-3 text-right">Failed</th><th className="py-2 pr-3 text-right">Success</th><th className="py-2 pr-3 text-right">Automation</th><th className="py-2">Top reasons</th></tr></thead>
              <tbody>
                {r.sites.map((s) => <SiteRow key={s.ats} s={s} />)}
                <SiteRow s={r.total} />
              </tbody>
            </table>
          </div>
        ) : <p className="mt-4 text-mute">No Autopilot runs on real postings yet.</p>}
      </section>

      {r.fields.length ? (
        <section data-testid="field-issues">
          <h2 className="font-display text-2xl">Fields that stopped it</h2>
          <p className="mt-1 text-sm text-mute">Fields a driver could not write, and required questions left open, most frequent first.</p>
          <ul className="mt-3 space-y-1 text-sm">
            {r.fields.map((f, i) => <li key={i}><span className="chip">{f.ats}</span> <span className={f.status === "failed" ? "text-rust-dark" : ""}>{f.status}</span> ×{f.count}: <span className="font-semibold">{f.label}</span> <span className="text-mute">({f.kind}{f.reason ? `, ${f.reason.slice(0, 80)}` : ""})</span></li>)}
          </ul>
        </section>
      ) : null}

      {r.recent.length ? (
        <section data-testid="recent-failures">
          <h2 className="font-display text-2xl">Runs that did not go through</h2>
          <p className="mt-1 text-sm text-mute">Each has a capture of the form: its fields, options and errors, never your answers. Download it to fix the site's driver.</p>
          <ul className="mt-3 space-y-2">
            {r.recent.map((x) => (
              <li key={x.id} className="card flex flex-wrap items-center justify-between gap-3 p-3 text-sm">
                <span><span className="chip">{x.ats}</span> <span className="font-semibold">{x.title}</span> · {x.company} · {STOP_LABEL[x.stop] ?? (x.stop || x.state)} · {ago(x.at)}<span className="block text-xs text-mute">{x.reason.slice(0, 160)}</span></span>
                {x.hasCapture ? <a className="btn btn-sm" href={`/api/reliability/capture/${x.id}`}>Download capture</a> : <span className="text-xs text-mute">No capture (older run)</span>}
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
