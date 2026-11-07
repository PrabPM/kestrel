"use client";

import Link from "next/link";
import { usePathname, useRouter } from "next/navigation";
import { useEffect, useRef, useState, useTransition } from "react";
import { useFormStatus } from "react-dom";
import { mintExtensionToken } from "@/app/actions";

export function NavLink({ href, children }: { href: string; children: React.ReactNode }) {
  const path = usePathname();
  const active = path === href || path.startsWith(href + "/");
  return <Link href={href} className={`rounded-lg px-3 py-1.5 text-sm font-medium transition ${active ? "bg-ink text-white" : "text-mute hover:bg-sand hover:text-ink"}`}>{children}</Link>;
}

/** Submit button that shows progress for slow server actions (refreshing every employer board takes a while). */
export function Pending({ children, busy, className = "btn" }: { children: React.ReactNode; busy: string; className?: string }) {
  const { pending } = useFormStatus();
  return <button className={className} disabled={pending}>{pending ? busy : children}</button>;
}

/**
 * Where reading the employer boards (and looking for new ones) has got. Follows a run that is under way
 * and reloads the page's data when it ends.
 */
export function BoardStatus() {
  const router = useRouter();
  const [st, setSt] = useState<{ ingest: { running: boolean; done: number; total: number; finishedAt?: number }; discovery: { running: boolean; note: string; finishedAt?: number }; rating?: { running: boolean; done: number; total: number; error?: string; finishedAt?: number; available: boolean; model: string }; boards: { total: number; live: number; bySource: Record<string, number> } } | null>(null);
  const wasRunning = useRef(false);
  const seenFinish = useRef<string | null>(null);
  const drawnAt = useRef(0);
  useEffect(() => {
    let stop = false;
    const tick = async () => {
      try {
        const r = await fetch("/api/jobs/status", { cache: "no-store" });
        if (r.ok && !stop) {
          const s = await r.json();
          setSt(s);
          const running = s.ingest.running || s.discovery.running || !!s.rating?.running;
          // A run that ended since the page was drawn (even one too quick to be seen running) means new data.
          const finish = `${s.ingest.finishedAt ?? ""}|${s.discovery.finishedAt ?? ""}|${s.rating?.finishedAt ?? ""}`;
          // While boards are read, roles land board by board: redraw now and then rather than only at the end.
          const ended = (wasRunning.current && !running) || (seenFinish.current !== null && finish !== seenFinish.current);
          if (ended || ((s.ingest.running || s.rating?.running) && Date.now() - drawnAt.current > 20_000)) { router.refresh(); drawnAt.current = Date.now(); }
          seenFinish.current = finish;
          wasRunning.current = running;
        }
      } catch { /* the next tick tries again */ }
      if (!stop) setTimeout(tick, wasRunning.current ? 2500 : 15000);
    };
    drawnAt.current = Date.now();
    void tick();
    return () => { stop = true; };
  }, [router]);
  if (!st) return null;
  const platforms = Object.keys(st.boards.bySource).length;
  return (
    <p className="mt-1 text-xs text-mute" data-testid="board-status">
      {st.boards.total.toLocaleString()} employer boards known on {platforms} platforms ({st.boards.live.toLocaleString()} with openings at the last read)
      {st.ingest.running ? <span className="font-semibold text-ink"> · Reading boards: {st.ingest.done.toLocaleString()} of {st.ingest.total.toLocaleString()}</span> : null}
      {st.discovery.running ? <span className="font-semibold text-ink"> · Looking for more employers…</span> : st.discovery.note ? <span> · Last search: {st.discovery.note}</span> : null}
      {st.rating?.running ? <span className="font-semibold text-ink" data-testid="rating-status"> · AI rating ({st.rating.model}): {st.rating.done} of {st.rating.total}</span>
        : st.rating?.error ? <span className="text-rust-dark" data-testid="rating-status"> · AI rating stopped: {st.rating.error}</span>
        : st.rating && !st.rating.available ? <span> · AI rating off (no working model key)</span> : null}
    </p>
  );
}

/** A <select> that submits its form on change. */
export function AutoSelect({ name, value, options }: { name: string; value: string; options: Array<[string, string]> }) {
  return (
    <select name={name} defaultValue={value} className="input !w-auto !py-1 text-xs" onChange={(e) => e.currentTarget.form?.requestSubmit()}>
      {options.map(([v, l]) => <option key={v} value={v}>{l}</option>)}
    </select>
  );
}

// ---- talking to the extension ---------------------------------------------------
// The extension's bridge script (content script on this origin) relays window messages.

type ExtMessage = { source?: string; type?: string; version?: string; connected?: boolean; email?: string; ok?: boolean; error?: string; running?: boolean; note?: string; saved?: boolean; sites?: number; on?: boolean; found?: number; lastScan?: number; lastError?: string; gmail?: boolean; gmailEmail?: string; progress?: string };

function useExtension() {
  const [ext, setExt] = useState<{ installed: boolean; connected: boolean; email?: string; running: boolean; note?: string; password?: boolean; sites?: number }>({ installed: false, connected: false, running: false });
  const listeners = useRef(new Set<(m: ExtMessage) => void>());
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (ev.source !== window || ev.origin !== location.origin) return;
      const m = ev.data as ExtMessage;
      if (m?.source !== "kestrel-ext") return;
      if (m.type === "ready" || m.type === "status") setExt((e) => ({ ...e, installed: true, connected: m.connected ?? e.connected, email: m.email ?? e.email }));
      if (m.type === "connected" && m.ok) setExt((e) => ({ ...e, installed: true, connected: true, email: m.email }));
      if (m.type === "autopilot") setExt((e) => ({ ...e, installed: true, running: !!m.running, note: m.note }));
      if (m.type === "account") setExt((e) => ({ ...e, installed: true, password: !!m.saved, sites: m.sites ?? 0 }));
      listeners.current.forEach((l) => l(m));
    };
    window.addEventListener("message", onMessage);
    const ping = () => window.postMessage({ source: "kestrel-app", type: "ping" }, location.origin);
    ping();
    const t = setTimeout(ping, 800); // the bridge may load after us
    return () => { window.removeEventListener("message", onMessage); clearTimeout(t); };
  }, []);
  const send = (msg: Record<string, unknown>) => window.postMessage({ source: "kestrel-app", ...msg }, location.origin);
  const once = (type: string, ms = 8000) => new Promise<ExtMessage | null>((resolve) => {
    const l = (m: ExtMessage) => { if (m.type === type) { listeners.current.delete(l); clearTimeout(t); resolve(m); } };
    const t = setTimeout(() => { listeners.current.delete(l); resolve(null); }, ms);
    listeners.current.add(l);
  });
  return { ext, send, once };
}

/** Reading employers' replies in Gmail, in this browser (the extension's outcomes.ts). */
export function GmailReplies() {
  const { ext, send, once } = useExtension();
  const [st, setSt] = useState<ExtMessage | null>(null);
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  useEffect(() => {
    if (!ext.installed) return;
    send({ type: "outcomes", action: "status" });
    // An extension from before reply tracking does not answer: say so rather than wait forever.
    void once("outcomes").then((r) => setSt(r ?? { type: "outcomes", lastError: "The extension did not answer. It may be an older version: reload Kestrel at chrome://extensions, then this page." }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ext.installed]);
  async function act(action: "on" | "off" | "scan") {
    setBusy(true);
    send({ type: "outcomes", action });
    const r = await once("outcomes", 120_000);
    setSt(r);
    setBusy(false);
    router.refresh();
  }
  if (!ext.installed) return <p className="text-sm text-mute">Install and connect the Kestrel extension to read replies in Gmail.</p>;
  if (!st) return <p className="text-sm text-mute">Asking the extension…</p>;
  if (st.on === undefined && st.lastError) return <p className="text-sm text-rust-dark" data-testid="replies-error">{st.lastError}</p>;
  if (!st.gmail) return <p className="text-sm text-mute">Connect Gmail from the Kestrel toolbar button first (the same access that reads verification codes).</p>;
  return (
    <div className="space-y-2 text-sm" data-testid="gmail-replies">
      <p>{st.on ? <span className="chip chip-moss">On</span> : <span className="chip">Off</span>} Reading {st.gmailEmail ?? "your Gmail"} every 30 minutes.{st.lastScan ? ` Last look ${new Date(st.lastScan).toLocaleString()}; ${st.found ?? 0} replies found so far.` : ""}</p>
      {st.progress ? <p className="text-mute" data-testid="replies-progress">First look under way: {st.progress} messages read. It carries on where it stopped.</p> : null}
      {st.lastError ? <p className="text-rust-dark" data-testid="replies-last-error">{st.lastError}</p> : null}
      <div className="flex flex-wrap gap-2">
        {st.on ? <><button className="btn btn-sm" disabled={busy} onClick={() => act("scan")} data-testid="replies-scan">{busy ? "Looking…" : "Look now"}</button><button className="btn btn-ghost btn-sm" disabled={busy} onClick={() => act("off")}>Turn off</button></>
          : <button className="btn btn-primary btn-sm" disabled={busy} onClick={() => act("on")} data-testid="replies-on">{busy ? "Reading the last 60 days…" : "Turn on"}</button>}
      </div>
    </div>
  );
}

export function ConnectExtension() {
  const { ext, send, once } = useExtension();
  const [state, setState] = useState<{ busy?: boolean; error?: string }>({});

  async function connect() {
    setState({ busy: true });
    const token = await mintExtensionToken();
    send({ type: "connect", token });
    const res = await once("connected");
    setState(res?.ok ? {} : { error: res?.error || "The extension did not answer. Reload this page after installing it." });
  }

  if (!ext.installed) return <p className="chip chip-amber">Extension not detected on this page</p>;
  return (
    <div className="flex flex-wrap items-center gap-3">
      {ext.connected ? <span className="chip chip-moss" data-testid="ext-connected">Connected{ext.email ? ` as ${ext.email}` : ""}</span> : <span className="chip chip-amber">Installed, not connected</span>}
      <button className={`btn ${ext.connected ? "" : "btn-primary"}`} disabled={state.busy} onClick={connect} data-testid="ext-connect">{state.busy ? "Connecting…" : ext.connected ? "Reconnect" : "Connect this browser"}</button>
      {ext.connected ? <button className="btn btn-ghost" onClick={() => send({ type: "disconnect" })}>Disconnect</button> : null}
      {state.error ? <p role="alert" className="w-full text-sm text-rust-dark">{state.error}</p> : null}
    </div>
  );
}

/**
 * The password for the account Kestrel makes on employers' own sites. It is typed here and handed
 * straight to the extension in this browser: it is not part of the profile and is never sent to the server.
 */
export function JobSitePassword() {
  const { ext, send, once } = useExtension();
  const [value, setValue] = useState("");
  const [state, setState] = useState<{ busy?: boolean; error?: string; done?: string }>({});
  async function save(password: string) {
    setState({ busy: true });
    send({ type: "account:set", password });
    const res = await once("account");
    setValue("");
    setState(res ? (res.error ? { error: res.error } : { done: password ? "Saved in this browser." : "Removed from this browser." }) : { error: "The extension did not answer. Reload this page after installing it." });
  }
  if (!ext.installed) return <p className="chip chip-amber">Install and connect the extension first: the password is kept there, in your browser, and nowhere else.</p>;
  const weak = value.length > 0 && !(value.length >= 8 && /[a-z]/.test(value) && /[A-Z]/.test(value) && /\d/.test(value) && /[^A-Za-z0-9]/.test(value));
  return (
    <div className="max-w-md space-y-2">
      <label className="block">
        <span className="label">Job-site password {ext.password ? <span className="chip chip-moss ml-2" data-testid="account-saved">Saved in this browser{ext.sites ? ` · used on ${ext.sites} site${ext.sites === 1 ? "" : "s"}` : ""}</span> : <span className="chip chip-amber ml-2">Not set</span>}</span>
        <input className="input" type="password" autoComplete="new-password" value={value} placeholder={ext.password ? "Type a new one to replace it" : "At least 8 characters"} onChange={(e) => { setState({}); setValue(e.target.value); }} data-testid="account-password" />
      </label>
      {weak ? <p className="text-xs text-rust-dark">Most employer sites want 8 or more characters with upper and lower case, a number and a symbol.</p> : null}
      <div className="flex flex-wrap items-center gap-3">
        <button type="button" className="btn btn-sm btn-dark" disabled={!value || state.busy} onClick={() => save(value)} data-testid="account-save">{state.busy ? "Saving…" : "Save in this browser"}</button>
        {ext.password ? <button type="button" className="btn btn-sm btn-ghost" disabled={state.busy} onClick={() => save("")}>Remove</button> : null}
        {state.done ? <span className="text-sm text-moss">{state.done}</span> : null}
        {state.error ? <span role="alert" className="text-sm text-rust-dark">{state.error}</span> : null}
      </div>
      <p className="text-xs text-mute">Use a password made for this, not one you use anywhere else: every employer site you apply through gets an account with it.</p>
    </div>
  );
}

export function AutopilotControl({ queued }: { queued: number }) {
  const { ext, send } = useExtension();
  const router = useRouter();
  const [, start] = useTransition();
  useEffect(() => {
    // While a run is in flight the queue changes under us; keep the server-rendered list fresh.
    if (!ext.running) return;
    const t = setInterval(() => start(() => router.refresh()), 3000);
    return () => clearInterval(t);
  }, [ext.running, router]);
  useEffect(() => { if (!ext.running) start(() => router.refresh()); }, [ext.running, router]);

  if (!ext.installed || !ext.connected) {
    return <div className="flex items-center gap-3"><span className="chip chip-amber">{ext.installed ? "Extension not connected" : "Extension not detected"}</span><Link href="/app/extension" className="btn btn-sm">Set up the extension</Link></div>;
  }
  return (
    <div className="flex flex-wrap items-center gap-3">
      {ext.running
        ? <button className="btn" onClick={() => send({ type: "autopilot", action: "stop" })} data-testid="autopilot-stop">Stop Autopilot</button>
        : <button className="btn btn-primary" disabled={!queued} onClick={() => send({ type: "autopilot", action: "start" })} data-testid="autopilot-start">Start Autopilot{queued ? ` · ${queued} queued` : ""}</button>}
      <span className="text-sm text-mute" data-testid="autopilot-note">{ext.running ? ext.note || "Working through your queue…" : ext.note || (queued ? "Runs in this browser. Keep the window open." : "Queue some roles first.")}</span>
    </div>
  );
}
