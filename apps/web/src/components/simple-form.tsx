"use client";
import { useActionState } from "react";
import type { FormState } from "@/app/actions";

/** A small card form for the account pages: forgot password, reset password. */
export function SimpleForm({ action, title, intro, button, fields, hidden = {} }: { action: (s: FormState, f: FormData) => Promise<FormState>; title: string; intro: string; button: string; fields: Array<{ name: string; label: string; type: string; autoComplete?: string; minLength?: number }>; hidden?: Record<string, string> }) {
  const [state, submit, pending] = useActionState(action, {});
  return (
    <form action={submit} className="card mx-auto w-full max-w-sm space-y-4 p-7">
      <div><h1 className="display text-3xl">{title}</h1><p className="mt-2 text-sm text-mute">{intro}</p></div>
      {Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      {fields.map((f) => <div key={f.name}><label className="label" htmlFor={f.name}>{f.label}</label><input className="input" id={f.name} name={f.name} type={f.type} autoComplete={f.autoComplete} minLength={f.minLength} required /></div>)}
      {state.error ? <p role="alert" className="rounded-lg bg-rust-soft px-3 py-2 text-sm text-rust-dark">{state.error}</p> : null}
      {state.ok ? <p role="status" className="rounded-lg bg-moss-soft px-3 py-2 text-sm">{state.ok}</p> : null}
      <button className="btn btn-primary btn-lg w-full" disabled={pending}>{pending ? "One moment…" : button}</button>
    </form>
  );
}
