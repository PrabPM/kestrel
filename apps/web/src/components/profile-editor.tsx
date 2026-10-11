"use client";

import { useState, useTransition } from "react";
import type { Profile } from "@kestrel/shared";
import { saveProfile } from "@/app/actions";
import { Basics, Demographics, EducationList, Eligibility, ExperienceList, Field, JobSiteAccount, ResumeUpload, Standing, csv } from "./profile-fields";

export function ProfileEditor({ initial, resumeName }: { initial: Profile; resumeName: string | null }) {
  const [p, setP] = useState<Profile>(initial);
  const [skills, setSkills] = useState(initial.skills.join(", "));
  const [titles, setTitles] = useState(initial.preferences.titles.join(", "));
  const [locations, setLocations] = useState(initial.preferences.locations.join(", "));
  const [exclude, setExclude] = useState(initial.preferences.excludeTitles.join(", "));
  const [companies, setCompanies] = useState(initial.preferences.excludeCompanies.join("\n"));
  const [msg, setMsg] = useState<{ ok?: string; error?: string }>({});
  const [pending, start] = useTransition();
  const set = (fn: (x: Profile) => Profile) => { setMsg({}); setP(fn); };
  const x = <K extends keyof Profile["extras"]>(k: K) => (v: Profile["extras"][K]) => set((s) => ({ ...s, extras: { ...s.extras, [k]: v } }));

  const save = () => start(async () => {
    const clean: Profile = {
      ...p, skills: csv(skills), preferences: { ...p.preferences, titles: csv(titles), locations: csv(locations), excludeTitles: csv(exclude), excludeCompanies: companies.split(/[\n,]+/).map((c) => c.trim()).filter(Boolean) },
      experience: p.experience.map((e) => ({ ...e, bullets: e.bullets.map((b) => b.trim()).filter(Boolean) })),
    };
    setMsg(await saveProfile(JSON.stringify(clean)));
  });

  const Section = (title: string, sub: string, body: React.ReactNode) => (
    <section className="card p-6"><h2 className="font-display text-2xl">{title}</h2><p className="mt-1 text-sm text-mute">{sub}</p><div className="mt-5">{body}</div></section>
  );

  return (
    <div className="space-y-6 pb-24">
      {Section("Resume", "The file attached to applications, and the starting point for your profile.", <ResumeUpload current={resumeName} onParsed={(next) => { setP(next); setSkills(next.skills.join(", ")); }} />)}
      {Section("Contact", "Goes on every application.", <Basics p={p} set={set} />)}
      {Section("Work history", "Fills repeating “work experience” blocks and grounds every drafted answer. Most recent first.", <ExperienceList p={p} set={set} />)}
      {Section("Education", "Fills education blocks, and lets fit scoring notice postings that ask for a degree you hold.", <EducationList p={p} set={set} />)}
      {Section("Skills and targets", "Used for fit scoring and for the roles your feed shows.", (
        <div className="grid gap-4 sm:grid-cols-2">
          <div className="sm:col-span-2"><Field label="Skills" value={skills} onChange={(v) => { setMsg({}); setSkills(v); }} hint="Comma-separated. Only what you would defend in an interview." /></div>
          <Field label="Titles you would take" value={titles} onChange={(v) => { setMsg({}); setTitles(v); }} />
          <Field label="Locations" value={locations} onChange={(v) => { setMsg({}); setLocations(v); }} hint="Include “Remote” if you would work remotely." />
          <div className="sm:col-span-2"><Field label="Never show me titles containing" value={exclude} onChange={(v) => { setMsg({}); setExclude(v); }} placeholder="director, principal, product marketing" hint="Comma-separated words or phrases, matched as whole words." /></div>
          <label className="block sm:col-span-2">
            <span className="label">Employers never to show or apply to ({companies.split(/[\n,]+/).filter((c) => c.trim()).length})</span>
            <textarea className="input min-h-28 font-mono text-xs" value={companies} onChange={(e) => { setMsg({}); setCompanies(e.target.value); }} placeholder={"One per line"} />
            <span className="mt-1 block text-xs text-mute">Places you have already applied, are not interested in, or know do not work. Autopilot will never open them.</span>
          </label>
          <Field label="Hide postings asking for more than this many years" type="number" value={p.preferences.maxYearsRequired?.toString() ?? ""} onChange={(v) => set((s) => ({ ...s, preferences: { ...s.preferences, maxYearsRequired: v === "" ? null : Math.max(0, Number(v)) } }))} />
          <Field label="Years of experience" type="number" value={p.extras.yearsExperience?.toString() ?? ""} onChange={(v) => x("yearsExperience")(v === "" ? null : Number(v))} />
          <Field label="Current employer, as forms should show it" value={p.extras.currentCompany} onChange={x("currentCompany")} hint="Leave blank to use your most recent role." />
          <Field label="Current title, as forms should show it" value={p.extras.currentTitle} onChange={x("currentTitle")} />
          <Field label="Salary expectation" value={p.extras.salaryExpectation} onChange={x("salaryExpectation")} placeholder="190000" />
          <Field label="Notice period" value={p.extras.noticePeriod} onChange={x("noticePeriod")} placeholder="2 weeks" />
          <Field label="Earliest start" value={p.extras.earliestStart} onChange={x("earliestStart")} placeholder="2 weeks after offer" />
          <Field label="How you usually hear about roles" value={p.extras.howHeard} onChange={x("howHeard")} placeholder="Company careers page" />
        </div>
      ))}
      {Section("Eligibility", "Asked on almost every form. Kestrel uses exactly what you set here and never infers it.", <Eligibility p={p} set={set} />)}
      {Section("Standing answers", "Questions nearly every employer asks. Kestrel replays exactly what you set and asks you when you have not.", <Standing p={p} set={set} />)}
      {Section("Employer-site accounts", "Many employers only show their form to someone signed in to an account on their own site. Kestrel can make that account and sign in for you.", <JobSiteAccount p={p} set={set} />)}
      {Section("Voluntary self-identification", "Optional questions US employers ask for reporting. Set what you want sent; leave blank to answer each time yourself.", <Demographics p={p} set={set} />)}

      <div className="fixed inset-x-0 bottom-0 z-10 border-t border-line bg-paper/95 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center justify-end gap-4 px-5 py-3">
          {msg.ok ? <span className="text-sm text-moss">{msg.ok}</span> : null}
          {msg.error ? <span role="alert" className="text-sm text-rust-dark">{msg.error}</span> : null}
          <button className="btn btn-primary" disabled={pending} onClick={save}>{pending ? "Saving…" : "Save profile"}</button>
        </div>
      </div>
    </div>
  );
}
