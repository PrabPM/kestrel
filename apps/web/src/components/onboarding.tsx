"use client";

import { useState, useTransition } from "react";
import type { Profile } from "@kestrel/shared";
import { finishOnboarding } from "@/app/actions";
import { Basics, Demographics, Eligibility, Field, JobSiteAccount, ResumeUpload, SalaryFields, Standing, csv } from "./profile-fields";

interface FamilyOption { id: string; label: string; blurb: string }

export function Onboarding({ initial, families, picked }: { initial: Profile; families: FamilyOption[]; picked: string[] }) {
  const [p, setP] = useState<Profile>(initial);
  const [fams, setFams] = useState<string[]>(picked);
  const [titles, setTitles] = useState(initial.preferences.titles.join(", "));
  const [locations, setLocations] = useState(initial.preferences.locations.join(", "));
  const [error, setError] = useState("");
  const [pending, start] = useTransition();
  const set = (fn: (x: Profile) => Profile) => setP(fn);

  function finish() {
    if (!p.basics.firstName || !p.basics.email) return setError("Add at least your name and email so applications can be filled.");
    setError("");
    const profile: Profile = { ...p, preferences: { ...p.preferences, titles: csv(titles), locations: csv(locations) } };
    start(async () => { const r = await finishOnboarding(JSON.stringify(profile), fams); if (r?.error) setError(r.error); });
  }

  const Step = ({ n, title, sub, children }: { n: number; title: string; sub: string; children: React.ReactNode }) => (
    <section className="card p-6 sm:p-8">
      <div className="flex items-baseline gap-4">
        <span className="font-display text-3xl text-rust">{n}</span>
        <div><h2 className="font-display text-2xl">{title}</h2><p className="mt-1 text-sm text-mute">{sub}</p></div>
      </div>
      <div className="mt-6">{children}</div>
    </section>
  );

  return (
    <div className="space-y-6">
      {Step({ n: 1, title: "Start with your resume", sub: "We read it into a profile you can correct. Nothing is sent anywhere until you apply.", children: <ResumeUpload onParsed={(next, suggested) => { setP(next); setFams((cur) => (cur.length ? cur : suggested)); }} /> })}
      {Step({ n: 2, title: "Check the basics", sub: "These go on every application, so they are worth thirty seconds.", children: (
        <>
          <Basics p={p} set={set} />
          <div className="mt-4 max-w-xs">
            <Field label="Years of professional experience" type="number" value={p.extras.yearsExperience?.toString() ?? ""} onChange={(v) => set((x) => ({ ...x, extras: { ...x.extras, yearsExperience: v === "" ? null : Math.max(0, Math.min(60, Number(v))) } }))} />
          </div>
        </>
      ) })}
      {Step({ n: 3, title: "What are you looking for?", sub: "Pick the kinds of roles you want in your feed. Leave them all off to see everything; change them any time.", children: (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            {families.map((f) => {
              const on = fams.includes(f.id);
              return (
                <button key={f.id} type="button" aria-pressed={on} onClick={() => setFams((cur) => (on ? cur.filter((x) => x !== f.id) : [...cur, f.id]))}
                  className={`rounded-xl border p-4 text-left transition ${on ? "border-ink bg-ink text-white" : "border-line bg-white hover:border-[#cdc3b2]"}`}>
                  <p className="font-semibold">{f.label}</p>
                  <p className={`mt-0.5 text-sm ${on ? "text-white/65" : "text-mute"}`}>{f.blurb}</p>
                </button>
              );
            })}
          </div>
          <div className="mt-5 grid gap-4 sm:grid-cols-2">
            <Field label="Titles you would take" value={titles} onChange={setTitles} placeholder="e.g. Data Analyst, Senior Data Analyst" hint="Comma-separated." />
            <Field label="Where" value={locations} onChange={setLocations} placeholder="San Francisco, New York, Remote" hint="Comma-separated. Include “Remote” if you would work remotely." />
          </div>
          <div className="mt-5 grid gap-4 sm:grid-cols-2"><SalaryFields p={p} set={set} /></div>
        </>
      ) })}
      {Step({ n: 4, title: "Answers Kestrel will never guess", sub: "Employers ask these on almost every form, and a wrong answer can cost you the job or worse. Set them once; anything you leave blank you will be asked each time.", children: (
        <div className="space-y-8">
          <Eligibility p={p} set={set} />
          <div className="border-t border-line pt-6"><p className="mb-4 font-semibold">Questions nearly every form asks</p><Standing p={p} set={set} /></div>
          <div className="max-w-xs border-t border-line pt-6"><Field label="Earliest you could start" value={p.extras.earliestStart} onChange={(v) => set((x) => ({ ...x, extras: { ...x.extras, earliestStart: v } }))} placeholder="Two weeks after an offer" /></div>
        </div>
      ) })}
      {Step({ n: 5, title: "Accounts on employers' sites", sub: "Workday and most other large applicant systems only show their form to someone signed in to that employer's site. Say yes and Kestrel registers you there and signs in itself, so an application runs from start to finish without you.", children: <JobSiteAccount p={p} set={set} /> })}
      {Step({ n: 6, title: "Pronouns and voluntary self-identification", sub: "Optional questions many employers ask. Pick what you want sent — “Prefer not to say” makes Kestrel decline for you — or leave a line blank to answer it yourself on each form.", children: <Demographics p={p} set={set} /> })}

      {error ? <p role="alert" className="rounded-xl bg-rust-soft px-4 py-3 text-sm text-rust-dark">{error}</p> : null}
      <div className="flex items-center justify-end gap-4 pb-10">
        <p className="text-sm text-mute">Everything here can be changed later under Profile.</p>
        <button type="button" className="btn btn-primary btn-lg" disabled={pending} onClick={finish}>{pending ? "Setting up…" : "Show me roles"}</button>
      </div>
    </div>
  );
}
