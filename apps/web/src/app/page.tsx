import Link from "next/link";
import { Check, Minus, X } from "lucide-react";
import { Logo } from "@/components/ui";
import { currentUser } from "@/lib/auth";
import { FAMILIES } from "@/lib/jobs/roles";
import { PRICING } from "@/lib/plans";

const REPORT: Array<{ s: "ok" | "you" | "sug"; q: string; a: string }> = [
  { s: "ok", q: "Work Experience 1 · Job Title", a: "Operations Manager" },
  { s: "ok", q: "School or University", a: "University of Michigan" },
  { s: "ok", q: "Are you legally authorized to work in the United States?", a: "Yes — from the answer you set" },
  { s: "sug", q: "What interests you about this role?", a: "Draft from your profile · review before inserting" },
  { s: "you", q: "Are you subject to a non-compete agreement?", a: "Legal question — Kestrel never fills this" },
];
const DOT = { ok: "bg-moss", you: "bg-amber", sug: "bg-slate" } as const;

const COMPARE: Array<{ row: string; a: "yes" | "no" | "part"; b: "yes" | "no" | "part"; k: "yes" | "no" | "part"; note?: string }> = [
  { row: "Fills multi-step enterprise forms, not just one-page ones", a: "part", b: "part", k: "yes" },
  { row: "Tells you field by field what it entered and what it could not", a: "no", b: "no", k: "yes" },
  { row: "Never guesses work-authorization or demographic answers", a: "part", b: "no", k: "yes" },
  { row: "Reuses your past answers when the question is worded differently", a: "no", b: "part", k: "yes" },
  { row: "Jobs read from the employer's own board, retired when it removes them", a: "part", b: "no", k: "yes" },
  { row: "Runs in your browser, as you — no server farm applying in your name", a: "yes", b: "no", k: "yes" },
  { row: "Can run unattended, end to end", a: "no", b: "yes", k: "yes", note: "opt-in, capped, with a receipt for every application" },
];
const Mark = ({ v }: { v: "yes" | "no" | "part" }) =>
  v === "yes" ? <Check className="mx-auto size-5 text-moss" aria-label="Yes" /> : v === "no" ? <X className="mx-auto size-5 text-rust" aria-label="No" /> : <Minus className="mx-auto size-5 text-mute" aria-label="Sometimes" />;

const FAQ = [
  ["Which application systems does it fill?", "Workday, Greenhouse, Lever and Ashby have dedicated handling and are tested against their real markup. Workable, SmartRecruiters, iCIMS, Oracle, SuccessFactors, BambooHR, Jobvite and a dozen more are covered by the general engine. On any other page, click the toolbar button and Kestrel will try."],
  ["Will it apply without me?", "Only if you turn Autopilot to “submit automatically”, and only for applications with nothing left to answer. In the default mode it fills everything, opens the tab, and you press Submit. Either way you get the full record of what was entered."],
  ["What will it refuse to do?", "Guess your work authorization, sponsorship, citizenship, demographic, disability or veteran answers; tick legal agreements you have not approved; solve CAPTCHAs; create employer accounts; or automate LinkedIn and Indeed, whose terms prohibit it."],
  ["Where do the jobs come from?", "Directly from employers' public job-board feeds — the same data their own careers pages show. A posting disappears from Kestrel when the employer takes it down, so you are not applying into the void."],
  ["Is it only for certain kinds of jobs?", "No. Postings are grouped into about twenty role families — engineering, data, design, product, marketing, sales, operations, finance and more. You choose the ones you want, the titles you never want to see, and how senior to go; your feed and Autopilot follow those choices."],
  ["How is my data handled?", "Your profile lives in your account and is sent to an application page only when you (or your Autopilot settings) say so. You can export or delete everything from Settings. Kestrel does not sell candidate data."],
];

export default async function Landing() {
  const user = await currentUser();
  const cta = user ? { href: "/app/jobs", label: "Open your dashboard" } : { href: "/signup", label: "Start free" };
  return (
    <div className="overflow-x-clip">
      <header className="mx-auto flex max-w-6xl items-center justify-between px-5 py-5">
        <Logo />
        <nav className="hidden items-center gap-7 text-sm font-medium text-mute md:flex">
          <a href="#how" className="hover:text-ink">How it works</a>
          <a href="#report" className="hover:text-ink">The fill report</a>
          <a href="#autopilot" className="hover:text-ink">Autopilot</a>
          <a href="#pricing" className="hover:text-ink">Pricing</a>
        </nav>
        <div className="flex items-center gap-2">
          {!user ? <Link href="/login" className="btn btn-ghost">Sign in</Link> : null}
          <Link href={cta.href} className="btn btn-dark">{cta.label}</Link>
        </div>
      </header>

      {/* Hero */}
      <section className="mx-auto grid max-w-6xl items-center gap-12 px-5 pb-20 pt-10 lg:grid-cols-[1.05fr_0.95fr] lg:pt-16">
        <div>
          <p className="eyebrow">Job applications, filled and tracked for you</p>
          <h1 className="display mt-5 text-5xl sm:text-6xl lg:text-[4.4rem]">
            Your job search, run for you. <span className="text-rust">With receipts.</span>
          </h1>
          <p className="mt-6 max-w-xl text-lg leading-relaxed text-mute">
            Kestrel reads employer job boards directly, ranks roles against your background, and fills the application — Workday included — in your own browser. Then it shows you every field it entered and the few it left for you.
          </p>
          <div className="mt-8 flex flex-wrap items-center gap-3">
            <Link href={cta.href} className="btn btn-primary btn-lg">{cta.label}</Link>
            <a href="/practice/workday.html" className="btn btn-lg">Try it on a practice application</a>
          </div>
          <p className="mt-4 text-sm text-mute">Autofill, tracker and saved answers are free. No card to start.</p>
        </div>

        <div className="relative">
          <div aria-hidden className="absolute -inset-6 -z-10 rounded-[2rem] bg-sand" />
          <div className="card overflow-hidden shadow-[0_24px_70px_-30px_rgba(23,26,31,0.45)]">
            <div className="flex items-center justify-between bg-ink px-5 py-4 text-white">
              <div>
                <p className="font-display text-lg">Senior Operations Manager</p>
                <p className="text-xs text-white/60">Acme · Step: My Experience</p>
              </div>
              <span className="rounded-full bg-white/15 px-2.5 py-1 text-xs font-semibold">Workday</span>
            </div>
            <div className="grid grid-cols-3 gap-2 px-5 pt-4 text-center">
              {[["14", "filled", "text-moss"], ["1", "needs you", "text-amber"], ["2", "to review", "text-slate"]].map(([n, l, c]) => (
                <div key={l} className="rounded-xl border border-line py-2.5">
                  <p className={`font-display text-2xl ${c}`}>{n}</p>
                  <p className="text-[0.7rem] font-medium text-mute">{l}</p>
                </div>
              ))}
            </div>
            <ul className="space-y-2 p-5">
              {REPORT.map((r) => (
                <li key={r.q} className="flex gap-3 rounded-xl border border-line px-3.5 py-2.5">
                  <span className={`mt-1.5 size-2 shrink-0 rounded-full ${DOT[r.s]}`} />
                  <div className="min-w-0">
                    <p className="truncate text-sm font-semibold">{r.q}</p>
                    <p className="truncate text-xs text-mute">{r.a}</p>
                  </div>
                </li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* Role families */}
      <section className="border-y border-line bg-white">
        <div className="mx-auto max-w-6xl px-5 py-16">
          <p className="eyebrow">Your search, your rules</p>
          <h2 className="display mt-3 max-w-2xl text-4xl">Tell it what you want once. It keeps to it.</h2>
          <div className="mt-8 flex flex-wrap gap-2">
            {FAMILIES.map((f) => <span key={f.id} className="chip !px-3 !py-1.5 !text-sm">{f.label}</span>)}
          </div>
          <p className="mt-6 max-w-3xl text-sm text-mute">
            Pick the role families you follow, the titles you never want to see, the seniority you will consider and where you will work. Those preferences live in your profile and shape everything: what the feed shows, how fit is scored against your own skills and degrees, and what Autopilot is allowed to queue.
          </p>
        </div>
      </section>

      {/* How it works */}
      <section id="how" className="mx-auto max-w-6xl px-5 py-20">
        <p className="eyebrow">How it works</p>
        <h2 className="display mt-3 text-4xl">From posting to submitted, in four moves.</h2>
        <ol className="mt-10 grid gap-5 md:grid-cols-2 lg:grid-cols-4">
          {[
            ["Discover", "Kestrel pulls openings straight from employers' own applicant systems, and retires them the day the employer does."],
            ["Rank", "Each role is scored against your titles, skills, level and location. Blockers — no sponsorship, clearance required, too many years asked — are flagged before you spend a minute."],
            ["Fill", "The extension completes the form from your profile: repeating work history, dropdowns, date pickers, resume upload. Step by step on multi-page forms."],
            ["Submit", "Autopilot submits each application once nothing is left to answer. Every one lands in your tracker."],
          ].map(([t, d], i) => (
            <li key={t} className="card p-6">
              <p className="font-display text-4xl text-rust">{i + 1}</p>
              <p className="mt-3 font-semibold">{t}</p>
              <p className="mt-1.5 text-sm leading-relaxed text-mute">{d}</p>
            </li>
          ))}
        </ol>
      </section>

      {/* Report */}
      <section id="report" className="bg-ink text-white">
        <div className="mx-auto grid max-w-6xl gap-12 px-5 py-20 lg:grid-cols-2">
          <div>
            <p className="eyebrow !text-[#f0a57f]">The fill report</p>
            <h2 className="display mt-3 text-4xl">An autofill that looks filled and submits blank is worse than none.</h2>
            <p className="mt-5 max-w-lg text-white/70">
              After every fill, Kestrel reads each field back from the page. What stuck is green. What the page rejected is listed. What only you can answer is waiting for you, with the reason.
            </p>
          </div>
          <ul className="space-y-4">
            {[
              ["It never guesses the answers that can hurt you", "Work authorization, sponsorship and self-identification answers come only from what you set by hand. If your answer does not match the options on the form, it stops and asks."],
              ["It remembers answers by meaning", "“Why do you want to work at Stripe?” and “What draws you to Ramp?” are the same question. Kestrel offers your earlier answer for review instead of pasting another company's name."],
              ["It leaves legal questions alone", "Non-competes, criminal history, citizenship, consent boxes: flagged, never filled, unless you explicitly allow consent acknowledgements in Autopilot."],
            ].map(([t, d]) => (
              <li key={t} className="rounded-2xl border border-white/12 bg-white/[0.04] p-6">
                <p className="font-semibold">{t}</p>
                <p className="mt-1.5 text-sm leading-relaxed text-white/65">{d}</p>
              </li>
            ))}
          </ul>
        </div>
      </section>

      {/* Autopilot */}
      <section id="autopilot" className="mx-auto max-w-6xl px-5 py-20">
        <div className="grid gap-12 lg:grid-cols-[0.9fr_1.1fr]">
          <div>
            <p className="eyebrow">Autopilot</p>
            <h2 className="display mt-3 text-4xl">Queue the roles you want. Come back to a list of what was sent.</h2>
            <p className="mt-5 text-mute">
              Autopilot works through your queue in your own browser: opens the application, fills it, drafts the short answers from your profile, and submits when nothing is left to answer. Anything that needs you waits in an open tab, already filled.
            </p>
            <Link href={cta.href} className="btn btn-primary mt-7">{cta.label}</Link>
          </div>
          <div className="grid gap-4 sm:grid-cols-2">
            {[
              ["Two modes", "Fill-and-wait, where you press every Submit. Or submit-when-complete, for applications with no open questions."],
              ["A daily cap you set", "Ten a day by default. Careful applications beat hundreds of automated ones, and employers now filter for the difference."],
              ["A receipt per application", "Every field, the value entered, and where it came from: your profile, a saved answer, or a draft."],
              ["Hard stops", "CAPTCHAs, sign-in walls and legal questions pause the run and hand the tab to you. They are never worked around."],
            ].map(([t, d]) => (
              <div key={t} className="card p-6">
                <p className="font-semibold">{t}</p>
                <p className="mt-1.5 text-sm leading-relaxed text-mute">{d}</p>
              </div>
            ))}
          </div>
        </div>
      </section>

      {/* Comparison */}
      <section className="border-y border-line bg-white">
        <div className="mx-auto max-w-5xl px-5 py-20">
          <p className="eyebrow">How it differs</p>
          <h2 className="display mt-3 text-4xl">Three kinds of job-application tool.</h2>
          <div className="mt-8 overflow-x-auto">
            <table className="w-full min-w-[640px] border-separate border-spacing-0 text-sm">
              <thead>
                <tr className="text-left text-xs uppercase tracking-wider text-mute">
                  <th className="pb-3 font-semibold"> </th>
                  <th className="w-36 pb-3 text-center font-semibold">Typical autofill extension</th>
                  <th className="w-36 pb-3 text-center font-semibold">Mass auto-apply bot</th>
                  <th className="w-36 rounded-t-xl bg-ink pb-3 pt-3 text-center font-semibold text-white">Kestrel</th>
                </tr>
              </thead>
              <tbody>
                {COMPARE.map((c, i) => (
                  <tr key={c.row}>
                    <td className="border-t border-line py-3.5 pr-4">{c.row}{c.note ? <span className="block text-xs text-mute">{c.note}</span> : null}</td>
                    <td className="border-t border-line text-center"><Mark v={c.a} /></td>
                    <td className="border-t border-line text-center"><Mark v={c.b} /></td>
                    <td className={`border-t border-ink-soft bg-ink text-center ${i === COMPARE.length - 1 ? "rounded-b-xl" : ""}`}><span className="inline-block rounded-full bg-white/10 p-1.5"><Mark v={c.k} /></span></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <p className="mt-4 text-xs text-mute">Categories, not named products: individual tools vary. A dash means “some do, or partly”.</p>
        </div>
      </section>

      {/* Pricing */}
      <section id="pricing" className="mx-auto max-w-5xl px-5 py-20">
        <p className="eyebrow">Pricing</p>
        <h2 className="display mt-3 text-4xl">The price is on this page. That should not be unusual.</h2>
        <div className="mt-10 grid gap-5 lg:grid-cols-2">
          <div className="card p-8">
            <p className="font-display text-2xl">Free</p>
            <p className="mt-1 text-sm text-mute">Everything you need to run a search.</p>
            <p className="display mt-6 text-5xl">$0</p>
            <ul className="mt-6 space-y-2.5 text-sm">
              {["Unlimited autofill with the fill report", "Job feed and fit scoring for the roles you choose", "Application tracker and saved answers", "Autopilot in fill-and-wait mode", "15 AI drafts and 3 tailored resumes a week"].map((x) => (
                <li key={x} className="flex gap-2.5"><Check className="mt-0.5 size-4 shrink-0 text-moss" />{x}</li>
              ))}
            </ul>
          </div>
          <div className="card border-ink bg-ink p-8 text-white">
            <p className="font-display text-2xl">Pro</p>
            <p className="mt-1 text-sm text-white/60">For the weeks you are applying in earnest.</p>
            <div className="mt-6 flex flex-wrap items-end gap-x-6 gap-y-2">
              {PRICING.map((p) => (
                <div key={p.id}>
                  <p className="display text-4xl">${p.price}</p>
                  <p className="text-xs text-white/60">{p.label} · {p.cadence}</p>
                </div>
              ))}
            </div>
            <ul className="mt-6 space-y-2.5 text-sm">
              {["Unlimited AI drafts, tailoring and cover notes", "Autopilot can submit when nothing is left to answer", "Higher daily cap", "Cancel in one click; pause when you get the offer"].map((x) => (
                <li key={x} className="flex gap-2.5"><Check className="mt-0.5 size-4 shrink-0 text-[#f0a57f]" />{x}</li>
              ))}
            </ul>
          </div>
        </div>
      </section>

      {/* FAQ */}
      <section className="mx-auto max-w-3xl px-5 pb-24">
        <h2 className="display text-4xl">Questions</h2>
        <div className="mt-6 divide-y divide-line border-y border-line">
          {FAQ.map(([q, a]) => (
            <details key={q} className="group py-5">
              <summary className="flex cursor-pointer list-none items-center justify-between gap-4 font-semibold">
                {q}<span className="text-xl text-mute transition-transform group-open:rotate-45">+</span>
              </summary>
              <p className="mt-3 text-sm leading-relaxed text-mute">{a}</p>
            </details>
          ))}
        </div>
      </section>

      <footer className="border-t border-line">
        <div className="mx-auto flex max-w-6xl flex-wrap items-center justify-between gap-4 px-5 py-8 text-sm text-mute">
          <Logo />
          <p>Kestrel fills applications as you, in your browser. It is not affiliated with Workday, Greenhouse, Lever or Ashby.</p>
          <p className="flex gap-4"><Link className="underline" href="/privacy">Privacy</Link><Link className="underline" href="/terms">Terms</Link></p>
        </div>
      </footer>
    </div>
  );
}
