"use client";

import { useRef, useState } from "react";
import { Plus, Trash2, Upload } from "lucide-react";
import type { Profile } from "@kestrel/shared";

export type SetProfile = (fn: (p: Profile) => Profile) => void;

export function Field({ label, value, onChange, type = "text", placeholder, hint }: { label: string; value: string; onChange: (v: string) => void; type?: string; placeholder?: string; hint?: string }) {
  return (
    <label className="block">
      <span className="label">{label}</span>
      <input className="input" type={type} value={value} placeholder={placeholder} onChange={(e) => onChange(e.target.value)} />
      {hint ? <span className="mt-1 block text-xs text-mute">{hint}</span> : null}
    </label>
  );
}

/** A deliberately explicit choice: "Not answered" is a real state, and it is the default. */
export function Choice<T extends string>({ label, value, options, onChange, hint }: { label: string; value: T | null; options: Array<[T, string]>; onChange: (v: T | null) => void; hint?: string }) {
  return (
    <fieldset>
      <legend className="label">{label}</legend>
      <div className="flex flex-wrap gap-2">
        {options.map(([v, text]) => (
          <button key={v} type="button" aria-pressed={value === v} onClick={() => onChange(value === v ? null : v)}
            className={`btn btn-sm ${value === v ? "btn-dark" : ""}`}>{text}</button>
        ))}
        {value === null ? <span className="chip chip-amber self-center">Not answered — Kestrel will ask you each time</span> : null}
      </div>
      {hint ? <p className="mt-1.5 text-xs text-mute">{hint}</p> : null}
    </fieldset>
  );
}

export function ResumeUpload({ current, onParsed }: { current?: string | null; onParsed: (profile: Profile, suggestedFamilies: string[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [state, setState] = useState<{ busy?: boolean; error?: string; note?: string; name?: string | null }>({ name: current });

  async function upload(file: File) {
    setState({ busy: true, name: file.name });
    const body = new FormData();
    body.append("file", file);
    const res = await fetch("/api/resume", { method: "POST", body });
    const json = await res.json().catch(() => ({}));
    if (!res.ok) return setState({ error: json.error || "Upload failed", name: current });
    onParsed(json.profile as Profile, (json.suggestedFamilies as string[]) ?? []);
    const f = json.found as { roles: number; schools: number; skills: number };
    setState({
      name: file.name,
      note: !json.readable ? "Saved. We could not read text from this file, so fill in your details below."
        : `Read ${f.roles} role${f.roles === 1 ? "" : "s"}, ${f.schools} school${f.schools === 1 ? "" : "s"} and ${f.skills} skills${json.via === "heuristic" ? " with the built-in reader — check them below" : ""}.`,
    });
  }

  return (
    <div
      onDragOver={(e) => e.preventDefault()}
      onDrop={(e) => { e.preventDefault(); const f = e.dataTransfer.files[0]; if (f) void upload(f); }}
      className="rounded-2xl border-2 border-dashed border-line bg-white px-6 py-8 text-center"
    >
      <Upload className="mx-auto size-6 text-rust" />
      <p className="mt-3 font-semibold">{state.name ? state.name : "Drop your resume here"}</p>
      <p className="mt-1 text-sm text-mute">PDF, DOCX or TXT, up to 5 MB. This is also the file Kestrel attaches to applications.</p>
      <input ref={input} type="file" accept=".pdf,.docx,.txt,application/pdf" className="hidden" onChange={(e) => { const f = e.target.files?.[0]; if (f) void upload(f); }} />
      <button type="button" className="btn mt-4" disabled={state.busy} onClick={() => input.current?.click()}>{state.busy ? "Reading…" : state.name ? "Replace file" : "Choose file"}</button>
      {state.note ? <p className="mt-3 text-sm text-moss">{state.note}</p> : null}
      {state.error ? <p role="alert" className="mt-3 text-sm text-rust-dark">{state.error}</p> : null}
    </div>
  );
}

const YN: Array<["yes" | "no", string]> = [["yes", "Yes"], ["no", "No"]];
const YND: Array<["yes" | "no" | "decline", string]> = [["yes", "Yes"], ["no", "No"], ["decline", "Prefer not to say"]];

export function Basics({ p, set }: { p: Profile; set: SetProfile }) {
  const b = (k: keyof Profile["basics"]) => ({ value: p.basics[k], onChange: (v: string) => set((x) => ({ ...x, basics: { ...x.basics, [k]: v } })) });
  return (
    <div className="grid gap-4 sm:grid-cols-2">
      <Field label="First name" {...b("firstName")} />
      <Field label="Last name" {...b("lastName")} />
      <Field label="Email" type="email" {...b("email")} />
      <Field label="Phone" {...b("phone")} placeholder="415 555 0134" />
      <Field label="City" {...b("city")} />
      <Field label="State / region" {...b("region")} placeholder="California" />
      <Field label="Country" {...b("country")} placeholder="United States" />
      <Field label="Postal code" {...b("postalCode")} />
      <div className="sm:col-span-2"><Field label="Street address" {...b("address")} hint="Only used on forms that ask for it." /></div>
      <Field label="LinkedIn" {...b("linkedin")} placeholder="https://www.linkedin.com/in/…" />
      <Field label="GitHub" {...b("github")} />
      <Field label="Website / portfolio" {...b("portfolio")} />
      <Field label="Headline" {...b("headline")} placeholder="Senior Product Manager, AI platforms" />
    </div>
  );
}

export function Eligibility({ p, set }: { p: Profile; set: SetProfile }) {
  const e = <K extends keyof Profile["eligibility"]>(k: K) => (v: Profile["eligibility"][K]) => set((x) => ({ ...x, eligibility: { ...x.eligibility, [k]: v } }));
  return (
    <div className="space-y-5">
      <Choice label="Are you legally authorized to work in the country you are applying in?" value={p.eligibility.authorizedToWork} options={YN} onChange={e("authorizedToWork")} />
      <Choice label="Will you now or in the future require visa sponsorship?" value={p.eligibility.needsSponsorship} options={YN} onChange={e("needsSponsorship")}
        hint="If yes, the feed flags postings that rule out sponsorship before you spend time on them." />
      <Choice label="Are you at least 18 years old?" value={p.eligibility.over18} options={YN} onChange={e("over18")} />
      <Choice label="Are you a U.S. citizen?" value={p.eligibility.usCitizen} options={YN} onChange={e("usCitizen")}
        hint="Used only for questions about U.S. citizenship. Questions about any other country's citizenship are always left to you." />
    </div>
  );
}

export function Standing({ p, set }: { p: Profile; set: SetProfile }) {
  const s = <K extends keyof Profile["standing"]>(k: K) => (v: Profile["standing"][K]) => set((x) => ({ ...x, standing: { ...x.standing, [k]: v } }));
  return (
    <div className="space-y-5">
      <Choice label="Have you worked for the company you are applying to before?" value={p.standing.previouslyEmployed} options={YN} onChange={s("previouslyEmployed")}
        hint="Set this to the answer that is true for almost every application; change it on the form for the exceptions." />
      <Choice label="Do you have relatives working at the company?" value={p.standing.relatedToEmployee} options={YN} onChange={s("relatedToEmployee")} />
      <Choice label="Are you willing to work on site or hybrid?" value={p.standing.worksOnsite} options={YN} onChange={s("worksOnsite")} />
      <Choice label="Do you agree to recruiting texts, job alerts and marketing messages?" value={p.standing.acceptsMarketing} options={YN} onChange={s("acceptsMarketing")} />
      <Choice label="May Kestrel tick the acknowledgements a form will not proceed without?" value={p.standing.acknowledge} options={[["yes", "Yes, tick them for me"], ["no", "No, leave them to me"]]} onChange={s("acknowledge")}
        hint="Covers boxes such as “I have read the privacy notice”, “the information I gave is accurate”, terms and agreements shown on the form, and typing your name as a signature. Questions of fact — non-competes, criminal history, another country's citizenship — are never answered for you either way." />
      <div className="max-w-sm"><Field label="Referred by" value={p.standing.referredBy} onChange={s("referredBy")} placeholder="NA" hint="A name, or NA if you are usually not referred." /></div>
    </div>
  );
}

export function Demographics({ p, set }: { p: Profile; set: SetProfile }) {
  const d = <K extends keyof Profile["demographics"]>(k: K) => (v: Profile["demographics"][K]) => set((x) => ({ ...x, demographics: { ...x.demographics, [k]: v } }));
  return (
    <div className="space-y-5">
      <Choice label="Pronouns" value={(p.basics.pronouns || null) as "he/him" | "she/her" | "they/them" | "decline" | null}
        options={[["he/him", "He/him"], ["she/her", "She/her"], ["they/them", "They/them"], ["decline", "Prefer not to say"]]}
        onChange={(v) => set((x) => ({ ...x, basics: { ...x.basics, pronouns: v ?? "" } }))} />
      <Choice label="Gender" value={p.demographics.gender} onChange={d("gender")} options={[["female", "Female"], ["male", "Male"], ["non_binary", "Non-binary"], ["decline", "Prefer not to say"]]} />
      <Choice label="Race / ethnicity" value={p.demographics.race} onChange={d("race")}
        options={[["american_indian", "American Indian or Alaska Native"], ["asian", "Asian"], ["black", "Black or African American"], ["hispanic", "Hispanic or Latino"], ["pacific_islander", "Native Hawaiian or Pacific Islander"], ["white", "White"], ["two_or_more", "Two or more"], ["decline", "Prefer not to say"]]} />
      <Choice label="Hispanic or Latino?" value={p.demographics.hispanic} options={YND} onChange={d("hispanic")} />
      <Choice label="Protected veteran?" value={p.demographics.veteran} options={YND} onChange={d("veteran")} />
      <Choice label="Do you have a disability?" value={p.demographics.disability} options={YND} onChange={d("disability")} />
    </div>
  );
}

export function ExperienceList({ p, set }: { p: Profile; set: SetProfile }) {
  const upd = (i: number, patch: Partial<Profile["experience"][number]>) => set((x) => ({ ...x, experience: x.experience.map((e, n) => (n === i ? { ...e, ...patch } : e)) }));
  return (
    <div className="space-y-4">
      {p.experience.map((e, i) => (
        <div key={i} className="rounded-xl border border-line p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="Title" value={e.title} onChange={(v) => upd(i, { title: v })} />
            <Field label="Company" value={e.company} onChange={(v) => upd(i, { company: v })} />
            <Field label="Location" value={e.location} onChange={(v) => upd(i, { location: v })} />
            <div className="grid grid-cols-2 gap-3">
              <Field label="Start" value={e.startDate} onChange={(v) => upd(i, { startDate: v })} placeholder="2022-03" />
              <Field label="End" value={e.current ? "" : e.endDate} onChange={(v) => upd(i, { endDate: v, current: false })} placeholder={e.current ? "Present" : "2024-06"} />
            </div>
          </div>
          <label className="mt-3 flex items-center gap-2 text-sm"><input type="checkbox" checked={e.current} onChange={(ev) => upd(i, { current: ev.target.checked, endDate: ev.target.checked ? "" : e.endDate })} /> I currently work here</label>
          <label className="mt-3 block">
            <span className="label">Accomplishments — one per line. Lead with the outcome and the number.</span>
            <textarea className="input min-h-28" value={e.bullets.join("\n")} onChange={(ev) => upd(i, { bullets: ev.target.value.split("\n") })} onBlur={() => upd(i, { bullets: e.bullets.map((b) => b.replace(/^[•\-*]\s*/, "").trim()).filter(Boolean) })} />
          </label>
          <button type="button" className="btn btn-ghost btn-sm mt-2" onClick={() => set((x) => ({ ...x, experience: x.experience.filter((_, n) => n !== i) }))}><Trash2 className="size-3.5" /> Remove role</button>
        </div>
      ))}
      <button type="button" className="btn btn-sm" onClick={() => set((x) => ({ ...x, experience: [...x.experience, { company: "", title: "", location: "", startDate: "", endDate: "", current: false, bullets: [] }] }))}><Plus className="size-4" /> Add role</button>
    </div>
  );
}

export function EducationList({ p, set }: { p: Profile; set: SetProfile }) {
  const upd = (i: number, patch: Partial<Profile["education"][number]>) => set((x) => ({ ...x, education: x.education.map((e, n) => (n === i ? { ...e, ...patch } : e)) }));
  return (
    <div className="space-y-4">
      {p.education.map((e, i) => (
        <div key={i} className="rounded-xl border border-line p-4">
          <div className="grid gap-3 sm:grid-cols-2">
            <Field label="School" value={e.school} onChange={(v) => upd(i, { school: v })} />
            <Field label="Degree" value={e.degree} onChange={(v) => upd(i, { degree: v })} placeholder="Master of Business Administration" />
            <Field label="Field of study" value={e.field} onChange={(v) => upd(i, { field: v })} />
            <div className="grid grid-cols-3 gap-3">
              <Field label="From" value={e.startDate} onChange={(v) => upd(i, { startDate: v })} placeholder="2017" />
              <Field label="To" value={e.endDate} onChange={(v) => upd(i, { endDate: v })} placeholder="2019" />
              <Field label="GPA" value={e.gpa} onChange={(v) => upd(i, { gpa: v })} />
            </div>
          </div>
          <button type="button" className="btn btn-ghost btn-sm mt-2" onClick={() => set((x) => ({ ...x, education: x.education.filter((_, n) => n !== i) }))}><Trash2 className="size-3.5" /> Remove</button>
        </div>
      ))}
      <button type="button" className="btn btn-sm" onClick={() => set((x) => ({ ...x, education: [...x.education, { school: "", degree: "", field: "", startDate: "", endDate: "", gpa: "" }] }))}><Plus className="size-4" /> Add school</button>
    </div>
  );
}

export const csv = (s: string) => s.split(",").map((x) => x.trim()).filter(Boolean);
