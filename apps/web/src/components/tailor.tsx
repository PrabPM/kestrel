"use client";

import { useActionState } from "react";
import type { Profile } from "@kestrel/shared";
import { tailor, type TailorState } from "@/app/actions";

export function TailorPanel({ jobId, experience }: { jobId: string; experience: Profile["experience"] }) {
  const [state, run, pending] = useActionState<TailorState, FormData>(tailor, {});
  const r = state.result;
  return (
    <section className="card p-6">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h2 className="font-display text-2xl">Tailor your resume to this role</h2>
          <p className="mt-1 text-sm text-mute">Reorders and tightens what is already true. It will not add skills, employers or numbers you did not give it.</p>
        </div>
        <form action={run}><input type="hidden" name="jobId" value={jobId} /><button className="btn btn-dark" disabled={pending}>{pending ? "Working…" : r ? "Run again" : "Tailor for this role"}</button></form>
      </div>
      {state.error ? <p role="alert" className="mt-4 rounded-lg bg-rust-soft px-3 py-2 text-sm text-rust-dark">{state.error}</p> : null}
      {r ? (
        <div className="mt-6 space-y-6">
          {r.via === "keywords" ? <p className="rounded-lg bg-slate-soft px-3 py-2 text-sm text-slate">No AI model is configured on this server, so this is a reordering of your own bullets toward what the posting asks for — nothing was rewritten.</p> : null}
          {r.unverified.length ? (
            <div className="rounded-lg bg-amber-soft px-3 py-2 text-sm text-amber">
              <p className="font-semibold">Check these numbers — they are not in your original bullets:</p>
              <ul className="mt-1 list-disc pl-5">{r.unverified.map((u) => <li key={u}>{u}</li>)}</ul>
            </div>
          ) : null}
          {r.summary ? <div><p className="label">Summary</p><p>{r.summary}</p></div> : null}
          {r.experience.map((e) => (
            <div key={e.index}>
              <p className="label">{experience[e.index]?.title} · {experience[e.index]?.company}</p>
              <ul className="list-disc space-y-1 pl-5 text-sm">{e.bullets.map((b, i) => <li key={i}>{b}</li>)}</ul>
            </div>
          ))}
          <div className="grid gap-5 sm:grid-cols-2">
            <div><p className="label">The posting asks for and you show</p><div className="flex flex-wrap gap-1.5">{r.covered.length ? r.covered.map((k) => <span key={k} className="chip chip-moss">{k}</span>) : <span className="text-sm text-mute">Nothing matched.</span>}</div></div>
            <div><p className="label">Asked for, not in your profile</p><div className="flex flex-wrap gap-1.5">{r.missing.length ? r.missing.map((k) => <span key={k} className="chip chip-amber">{k}</span>) : <span className="text-sm text-mute">No gaps found.</span>}</div><p className="mt-2 text-xs text-mute">Add these to your profile only if they are true.</p></div>
          </div>
          {r.skills.length ? <div><p className="label">Skills, most relevant first</p><p className="text-sm">{r.skills.join(" · ")}</p></div> : null}
          {r.coverNote ? <div><p className="label">Cover note</p><p className="whitespace-pre-wrap text-sm">{r.coverNote}</p></div> : null}
        </div>
      ) : null}
    </section>
  );
}
