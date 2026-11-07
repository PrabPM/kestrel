"use client";

import Link from "next/link";
import { useActionState } from "react";
import type { FormState } from "@/app/actions";

export function AuthForm({ mode, action }: { mode: "login" | "signup"; action: (s: FormState, f: FormData) => Promise<FormState> }) {
  const [state, submit, pending] = useActionState(action, {});
  const signup = mode === "signup";
  return (
    <form action={submit} className="card mx-auto w-full max-w-sm space-y-4 p-7">
      <div>
        <h1 className="display text-3xl">{signup ? "Start your search" : "Welcome back"}</h1>
        <p className="mt-2 text-sm text-mute">{signup ? "Free to use. No card, no weekly plan that renews behind your back." : "Sign in to your Kestrel account."}</p>
      </div>
      <div>
        <label className="label" htmlFor="email">Email</label>
        <input className="input" id="email" name="email" type="email" autoComplete="email" required />
      </div>
      <div>
        <label className="label" htmlFor="password">Password</label>
        <input className="input" id="password" name="password" type="password" autoComplete={signup ? "new-password" : "current-password"} minLength={8} required />
      </div>
      {state.error ? <p role="alert" className="rounded-lg bg-rust-soft px-3 py-2 text-sm text-rust-dark">{state.error}</p> : null}
      {!signup ? <p className="text-right text-sm"><Link className="text-mute underline" href="/forgot">Forgot your password?</Link></p> : null}
      <button className="btn btn-primary btn-lg w-full" disabled={pending}>{pending ? "One moment…" : signup ? "Create account" : "Sign in"}</button>
      <p className="text-center text-sm text-mute">
        {signup ? <>Already have an account? <Link className="font-semibold text-ink underline" href="/login">Sign in</Link></> : <>New here? <Link className="font-semibold text-ink underline" href="/signup">Create an account</Link></>}
      </p>
    </form>
  );
}
