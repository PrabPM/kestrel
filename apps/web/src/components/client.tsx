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

/** The application Autopilot is showing in the frame on the Autopilot page. */
type ApFrame = { runId: string; url: string; title: string; company: string };
type ExtMessage = { source?: string; type?: string; version?: string; connected?: boolean; email?: string; ok?: boolean; error?: string; running?: boolean; note?: string; here?: boolean; frame?: ApFrame | null; frames?: ApFrame[]; tabs?: ApFrame[]; away?: boolean; saved?: boolean; sites?: number; fallback?: boolean; on?: boolean; found?: number; lastScan?: number; lastError?: string; gmail?: boolean; gmailEmail?: string; progress?: string };

function useExtension() {
  const [ext, setExt] = useState<{ installed: boolean; connected: boolean; email?: string; running: boolean; note?: string; here?: boolean; frames: ApFrame[]; tabs: ApFrame[]; away?: boolean; password?: boolean; sites?: number; older?: boolean }>({ installed: false, connected: false, running: false, frames: [], tabs: [] });
  const listeners = useRef(new Set<(m: ExtMessage) => void>());
  useEffect(() => {
    const onMessage = (ev: MessageEvent) => {
      if (ev.source !== window || ev.origin !== location.origin) return;
      const m = ev.data as ExtMessage;
      if (m?.source !== "kestrel-ext") return;
      if (m.type === "ready" || m.type === "status") setExt((e) => ({ ...e, installed: true, connected: m.connected ?? e.connected, email: m.email ?? e.email }));
      if (m.type === "connected" && m.ok) setExt((e) => ({ ...e, installed: true, connected: true, email: m.email }));
      // An older extension sends one `frame`; a newer one every application it is showing, side by side.
      if (m.type === "autopilot") setExt((e) => ({ ...e, installed: true, running: !!m.running, note: m.note, here: !!m.here, frames: m.frames ?? (m.frame ? [m.frame] : []), tabs: m.tabs ?? [], away: !!m.away }));
      if (m.type === "account") setExt((e) => ({ ...e, installed: true, password: !!m.saved, sites: m.sites ?? 0, older: !!m.fallback }));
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
  const [older, setOlder] = useState("");
  const [state, setState] = useState<{ busy?: boolean; error?: string; done?: string }>({});
  async function save(password: string) {
    setState({ busy: true });
    send({ type: "account:set", password });
    const res = await once("account");
    setValue("");
    setState(res ? (res.error ? { error: res.error } : { done: password ? "Saved in this browser." : "Removed from this browser." }) : { error: "The extension did not answer. Reload this page after installing it." });
  }
  /** The older password goes the same way, on its own: the job-site password stays as it is. Empty removes it. */
  async function saveOlder(fallback: string) {
    setState({ busy: true });
    send({ type: "account:set", fallback });
    const res = await once("account");
    setOlder("");
    setState(res ? (res.error ? { error: res.error } : { done: fallback ? "Older password saved in this browser." : "Older password removed." }) : { error: "The extension did not answer. Reload this page after installing it." });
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
      {ext.password ? (
        <>
          <label className="block pt-2">
            <span className="label">Older password (optional) {ext.older ? <span className="chip chip-moss ml-2" data-testid="account-fallback-saved">Saved in this browser</span> : null}</span>
            <input className="input" type="password" autoComplete="new-password" value={older} placeholder={ext.older ? "Type a new one to replace it" : "For accounts you made with another password"} onChange={(e) => { setState({}); setOlder(e.target.value); }} data-testid="account-fallback" />
          </label>
          <div className="flex flex-wrap items-center gap-3">
            <button type="button" className="btn btn-sm" disabled={!older || state.busy} onClick={() => saveOlder(older)} data-testid="account-fallback-save">Save older password</button>
            {ext.older ? <button type="button" className="btn btn-sm btn-ghost" disabled={state.busy} onClick={() => saveOlder("")}>Remove</button> : null}
          </div>
          <p className="text-xs text-mute">Kestrel tries it once per site, on the site's sign-in, where the job-site password was turned down on an account that already existed (and first there, once it has got in). Never for a new account. Kept in this browser only.</p>
        </>
      ) : null}
    </div>
  );
}

/**
 * The Autopilot page's working area. Started here, Autopilot works through the queue in this tab: up to three
 * applications at once open side by side, each is filled (and submitted, by the rules) in its own frame, and the next
 * one takes its place, as on Jobright's agent page but several at a time. Sites that keep the candidate signed in
 * (Workday, Oracle…) go in a background tab of their own, one at a time, listed above the frames. Without the
 * extension's frame support (an older build), or started "in background tabs", it runs in tabs of its own as before.
 */
export function AutopilotWorkspace({ queued, tools, rules, queue }: { queued: number; tools: React.ReactNode; rules: React.ReactNode; queue: React.ReactNode }) {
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
  const shown = ext.frames.map((f) => f.runId).join(",");
  useEffect(() => { if (shown) start(() => router.refresh()); }, [shown, router]);

  // A Start that the extension never answers (its link to this page went stale when the extension was reloaded) must
  // not look like nothing at all: the owner pressed Start and the queue simply sat there (8 Nov 2026).
  const [asked, setAsked] = useState(0);
  const [silent, setSilent] = useState(false);
  useEffect(() => {
    if (!asked) return;
    if (ext.running) { setAsked(0); setSilent(false); return; }
    const t = setTimeout(() => setSilent(true), 6000);
    return () => clearTimeout(t);
  }, [asked, ext.running]);
  const begin = (here: boolean) => { setSilent(false); setAsked(Date.now()); send({ type: "autopilot", action: "start", ...(here ? { here: true } : {}) }); };

  const live = ext.running && ext.here;
  const control = !ext.installed || !ext.connected
    ? <div className="flex items-center gap-3"><span className="chip chip-amber">{ext.installed ? "Extension not connected" : "Extension not detected"}</span><Link href="/app/extension" className="btn btn-sm">Set up the extension</Link></div>
    : (
      <div className="flex flex-wrap items-center gap-3">
        {ext.running
          ? <button className="btn" onClick={() => send({ type: "autopilot", action: "stop" })} data-testid="autopilot-stop">Stop Autopilot</button>
          : <>
              <button className="btn btn-primary" disabled={!queued} onClick={() => begin(true)} data-testid="autopilot-start">Start Autopilot{queued ? ` · ${queued} queued` : ""}</button>
              <button className="btn btn-ghost btn-sm" disabled={!queued} onClick={() => begin(false)} data-testid="autopilot-start-tabs" title="Each application in a background tab of its own, as before">In background tabs</button>
            </>}
        {silent && !ext.running ? <p role="alert" className="w-full text-sm text-rust-dark" data-testid="autopilot-silent">The Kestrel extension did not answer. Reload this page, then press Start again.</p> : null}
        <span className="text-sm text-mute" data-testid="autopilot-note">{ext.running ? ext.note || "Working through your queue…" : ext.note || (queued ? "Applies right on this page, up to three at a time. Keep this tab open." : "Queue some roles first.")}</span>
      </div>
    );
  // Side by side while there is room: one wide, two halves, three thirds from 1280 px. All of them on screen: Chrome
  // slows a frame scrolled out of view.
  const cols = ext.frames.length >= 3 ? "lg:grid-cols-2 xl:grid-cols-3" : ext.frames.length === 2 ? "lg:grid-cols-2" : "";
  return (
    <>
      <section className="card flex flex-wrap items-center justify-between gap-4 p-6">
        {control}
        <div className="flex flex-wrap gap-2">{tools}</div>
      </section>
      {live ? (
        <section className="space-y-4" data-testid="autopilot-live">
          {ext.tabs.length ? (
            <div className="card flex flex-wrap items-center gap-3 px-4 py-2 text-sm" data-testid="autopilot-away">
              <span className="text-mute">In a tab of its own:</span>
              {ext.tabs.map((t) => (
                <span key={t.runId} className="flex items-center gap-2">
                  <span className="font-semibold">{t.title}</span><span className="text-mute">· {t.company}</span>
                  <button className="btn btn-sm" onClick={() => send({ type: "autopilot", action: "show", runId: t.runId })}>Show that tab</button>
                </span>
              ))}
            </div>
          ) : null}
          {ext.frames.length ? (
            <div className={`grid items-start gap-4 ${cols}`} data-testid="autopilot-frames">
              {ext.frames.map((f) => (
                <div key={f.runId} className="card overflow-hidden">
                  <div className="flex items-center justify-between gap-3 border-b border-line px-4 py-2 text-sm">
                    <span className="min-w-0 truncate" data-testid="autopilot-frame-title"><span className="font-semibold">{f.title}</span><span className="text-mute"> · {f.company}</span></span>
                    <span className="chip chip-rust shrink-0">Applying</span>
                  </div>
                  <iframe
                    src={f.url}
                    // The extension knows which application a frame is by its name.
                    name={`kestrel-run:${f.runId}`}
                    title={`Application: ${f.title}`}
                    className="block h-[calc(100vh-220px)] min-h-[560px] w-full bg-white"
                    // Everything an application needs, except taking over this page (some sites try to leave frames).
                    sandbox="allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox allow-modals allow-downloads allow-storage-access-by-user-activation"
                    allow="clipboard-read; clipboard-write"
                    data-testid="autopilot-frame"
                  />
                </div>
              ))}
            </div>
          ) : (
            <div className="card grid h-[30vh] place-items-center px-6 text-center text-mute" data-testid="autopilot-waiting">
              <p>{ext.note || "Getting the next application…"}</p>
            </div>
          )}
          <details className="card p-4">
            <summary className="cursor-pointer text-sm font-semibold">Queue</summary>
            <div className="mt-3 max-h-[60vh] overflow-auto">{queue}</div>
          </details>
        </section>
      ) : (
        <section className="grid gap-6 lg:grid-cols-[1fr_1.4fr]">
          {rules}
          <div>{queue}</div>
        </section>
      )}
    </>
  );
}
