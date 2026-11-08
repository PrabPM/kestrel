"use client";

import { useRef, useState } from "react";
import { Plus, Trash2, Upload } from "lucide-react";
import type { Profile } from "@kestrel/shared";
import { JobSitePassword } from "./client";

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
      <div className="sm:col-span-2"><Field label="Languages you speak" value={p.extras.languages.join(", ")} placeholder="English, Hindi"
        onChange={(v) => set((x) => ({ ...x, extras: { ...x.extras, languages: v.split(",").map((l) => l.replace(/^\s+/, "")) } }))}
        hint="Separated by commas. Used for “Do you speak any other languages?” and “Which languages do you speak?”. Proficiency levels are left to you." /></div>
    </div>
  );
}

/** The pay the candidate is after, per year. Forms that ask per month or per hour are answered from it. */
export function SalaryFields({ p, set }: { p: Profile; set: SetProfile }) {
  const num = (v: string) => { const n = Number(v.replace(/[^\d.]/g, "")); return v.trim() === "" || !Number.isFinite(n) ? null : Math.round(n); };
  const x = (k: "salaryMin" | "salaryMax") => (v: string) => set((s) => ({ ...s, extras: { ...s.extras, [k]: num(v) } }));
  return (
    <div className="grid gap-4 sm:col-span-2 sm:grid-cols-3">
      <Field label="Salary expectation, from (per year)" value={p.extras.salaryMin?.toString() ?? ""} onChange={x("salaryMin")} placeholder="150000" />
      <Field label="to (per year)" value={p.extras.salaryMax?.toString() ?? ""} onChange={x("salaryMax")} placeholder="200000" />
      <Field label="Currency" value={p.extras.salaryCurrency} onChange={(v) => set((s) => ({ ...s, extras: { ...s.extras, salaryCurrency: v.trim().toUpperCase().slice(0, 3) } }))} placeholder="USD"
        hint="Forms that ask per month or per hour get it worked out; a form asking in another currency is left to you." />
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
      <Choice label="Are you also a citizen of any other country?" value={p.eligibility.otherCitizenship} options={YN} onChange={e("otherCitizenship")}
        hint="For “Do you hold dual citizenship?” and “Are you also a citizen of another country?”. Which countries, if asked, is left to you." />
      <Choice label="Are you a “U.S. person” for export-control purposes?" value={p.eligibility.usPerson} options={YN} onChange={e("usPerson")}
        hint="A U.S. citizen, lawful permanent resident, refugee or asylee. Defence, aerospace and chip employers ask this. Leave it unset and a U.S. citizen is taken to be one; nobody else is." />
      <Choice label="Do you currently hold an active U.S. security clearance?" value={p.eligibility.holdsClearance} options={YN} onChange={e("holdsClearance")} />
      <Choice label="Are you willing to obtain a security clearance?" value={p.eligibility.clearanceWilling} options={YN} onChange={e("clearanceWilling")} />
      <div className="max-w-sm"><Field label="Country of citizenship" value={p.eligibility.citizenship} onChange={e("citizenship")} placeholder="United States"
        hint="Given only when a form asks for your citizenship or nationality outright. Leave blank to answer it yourself each time." /></div>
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
      <Choice label="Are you willing to work remotely?" value={p.standing.worksRemote} options={YN} onChange={s("worksRemote")} />
      <Choice label="Are you willing to relocate for a role?" value={p.extras.willingToRelocate} options={YN}
        onChange={(v) => set((x) => ({ ...x, extras: { ...x.extras, willingToRelocate: v } }))} />
      <Choice label="Will you require relocation assistance?" value={p.extras.needsRelocationAssistance} options={YN}
        onChange={(v) => set((x) => ({ ...x, extras: { ...x.extras, needsRelocationAssistance: v } }))}
        hint="Asked apart from being willing to move. Many employers screen out candidates who need a relocation package, so say No unless you do." />
      <Choice label="Do you agree to recruiting texts, job alerts and marketing messages?" value={p.standing.acceptsMarketing} options={YN} onChange={s("acceptsMarketing")} />
      <Choice label="May Kestrel tick the acknowledgements a form will not proceed without?" value={p.standing.acknowledge} options={[["yes", "Yes, tick them for me"], ["no", "No, leave them to me"]]} onChange={s("acknowledge")}
        hint="Covers boxes such as “I have read the privacy notice”, “the information I gave is accurate”, terms and agreements shown on the form, and typing your name as a signature. Questions of fact — non-competes, criminal history, another country's citizenship — are never answered for you either way." />
      <div className="max-w-sm"><Field label="Referred by" value={p.standing.referredBy} onChange={s("referredBy")} placeholder="NA" hint="A name, or NA if you are usually not referred." /></div>
      <div className="border-t border-line pt-5">
        <p className="mb-1 font-semibold">Legal questions</p>
        <p className="mb-4 text-xs text-mute">Many large employers will not take an application without these. Kestrel enters exactly what you set, only where the question is asked plainly, and leaves anything worded differently, or asking for details, to you. Leave a line unset and you are asked each time.</p>
        <div className="space-y-5">
          <Choice label="Are you bound by a non-compete, non-solicitation or similar agreement?" value={p.standing.nonCompete} options={YN} onChange={s("nonCompete")} />
          <Choice label="If offered the job, will you consent to a background check and drug screen?" value={p.standing.backgroundCheck} options={YN} onChange={s("backgroundCheck")} />
          <Choice label="Do you have a conflict of interest: a financial interest in, or close tie to, an employer's client or competitor?" value={p.standing.conflictOfInterest} options={YN} onChange={s("conflictOfInterest")} />
          <Choice label="Have you been employed by the federal, state or local government (or as a public official) in the last 5 years?" value={p.standing.governmentEmployee} options={YN} onChange={s("governmentEmployee")} />
          <Choice label="Has a regulator (the Federal Reserve, FINRA, the SEC…) ever barred, disciplined or investigated you?" value={p.standing.regulatoryHistory} options={YN} onChange={s("regulatoryHistory")}
            hint="Banks and brokers ask this. Where a form asks for details as well, it is always left to you." />
          <Choice label="Have you ever been convicted of a crime?" value={p.standing.conviction} options={YN} onChange={s("conviction")}
            hint="Some places do not allow employers to ask this before an offer. Where a form asks for details as well, it is always left to you." />
        </div>
      </div>
    </div>
  );
}

/** The account employers' own sites ask for before their form: whether Kestrel makes it, and under what name. */
export function JobSiteAccount({ p, set }: { p: Profile; set: SetProfile }) {
  const a = <K extends keyof Profile["account"]>(k: K) => (v: Profile["account"][K]) => set((x) => ({ ...x, account: { ...x.account, [k]: v } }));
  return (
    <div className="space-y-5">
      <Choice label="May Kestrel create your account on an employer's site, and sign in to it, when the site asks for one?" value={p.account.signIn}
        options={[["yes", "Yes, do it for me"], ["no", "No, I will sign in myself"]]} onChange={a("signIn")}
        hint="Workday, iCIMS, Oracle, SuccessFactors, UKG and others keep each application behind an account on that employer's site. With this on, Kestrel registers you there the first time and signs in after that, then carries on to the form. It never answers a CAPTCHA and never uses “Sign in with Google”; where a site emails a code or a link first, it stops and tells you." />
      {p.account.signIn === "yes" ? (
        <>
          <div className="grid gap-4 sm:grid-cols-2">
            <Field label="Email to register with" value={p.account.email} onChange={a("email")} placeholder={p.basics.email || "Your profile email"} hint="Leave blank to use your profile email." />
            <Field label="User name" value={p.account.username} onChange={a("username")} placeholder="For sites that ask for one" hint="A few older sites want a user name as well as an email." />
          </div>
          <JobSitePassword />
          {p.standing.acknowledge !== "yes" ? <p className="chip chip-amber">Creating an account means ticking the site's terms box. Allow acknowledgements under Standing answers, or Kestrel will stop there.</p> : null}
        </>
      ) : null}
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
      <Choice label="Do you identify as LGBTQ+?" value={p.demographics.lgbtq} options={YND} onChange={d("lgbtq")}
        hint="“Prefer not to say” also declines any question about sexual orientation. A question that asks you to pick an orientation is answered only that way." />
      <Choice label="Do you identify as transgender?" value={p.demographics.transgender} options={YND} onChange={d("transgender")} />
      <Choice label="Sexual orientation" value={p.demographics.orientation}
        options={[["heterosexual", "Heterosexual / straight"], ["gay_lesbian", "Gay or lesbian"], ["bisexual", "Bisexual"], ["queer", "Queer"], ["asexual", "Asexual"], ["other", "Other"], ["decline", "Prefer not to say"]]}
        onChange={d("orientation")} hint="Some voluntary surveys ask this directly. Unset, it follows your LGBTQ+ answer." />
      <Field label="Age (for surveys that ask an age range)" value={p.demographics.age == null ? "" : String(p.demographics.age)}
        placeholder="e.g. 32"
        onChange={(t) => set((x) => ({ ...x, demographics: { ...x.demographics, age: /^\s*\d{1,3}\s*$/.test(t) ? Number(t) : null } }))}
        hint="Only the band the form asks for is ever chosen from it. Leave empty to decline." />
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
