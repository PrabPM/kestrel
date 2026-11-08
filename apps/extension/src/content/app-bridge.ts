import { send } from "../messages";

/**
 * Runs only on the Kestrel web app's own origin. The "Connect extension" page
 * posts a freshly minted API token; we hand it to the service worker. No
 * extension ID needs to be known to the page, and nothing here runs on ATS sites.
 */
const VERSION = chrome.runtime.getManifest().version;
const post = (msg: Record<string, unknown>) => window.postMessage({ source: "kestrel-ext", ...msg }, location.origin);

window.addEventListener("message", async (ev) => {
  if (ev.source !== window || ev.origin !== location.origin) return;
  const msg = ev.data as { source?: string; type?: string; token?: string; action?: string; password?: string; fallback?: string; here?: boolean; runId?: string };
  if (!msg || msg.source !== "kestrel-app") return;
  // The extension was reloaded under this page (an update): this script is cut off from it. The app page is
  // Kestrel's own, so reload it to get the new script, rather than answer "Extension context invalidated".
  if (!chrome.runtime?.id) { location.reload(); return; }

  if (msg.type === "ping") {
    const s = await send({ type: "status" });
    post({ type: "status", version: VERSION, connected: s.ok && s.data.connected, email: s.ok ? s.data.email : undefined });
    const a = await send({ type: "autopilot:status" });
    if (a.ok) post({ type: "autopilot", ...a.data });
    const acct = await send({ type: "account:status" });
    if (acct.ok) post({ type: "account", ...acct.data });
  } else if (msg.type === "autopilot") {
    // "here": this tab shows each application in the frame on its Autopilot page, one after another (no new tabs).
    if (msg.action === "show") { await send({ type: "autopilot:show", runId: typeof msg.runId === "string" ? msg.runId : undefined }); return; }
    const a = msg.action === "stop" ? await send({ type: "autopilot:stop" }) : msg.action === "status" ? await send({ type: "autopilot:status" }) : await send({ type: "autopilot:start", here: !!msg.here });
    post(a.ok ? { type: "autopilot", ...a.data } : { type: "autopilot", running: false, note: a.error });
  } else if (msg.type === "connect" && typeof msg.token === "string") {
    const r = await send({ type: "connect", token: msg.token, apiBase: location.origin });
    post({ type: "connected", ok: r.ok, error: r.ok ? undefined : r.error, email: r.ok ? r.data.email : undefined });
  } else if (msg.type === "account:set" && (typeof msg.password === "string" || typeof msg.fallback === "string")) {
    // The job-site password goes from the page straight into this browser's extension storage. It is not sent to the server.
    // So does the older one (`fallback`, on its own; empty removes it), which leaves the job-site password as it is.
    const r = typeof msg.fallback === "string" ? await send({ type: "account:set", fallback: msg.fallback }) : msg.password ? await send({ type: "account:set", password: msg.password }) : await send({ type: "account:clear" });
    // A refusal leaves what is saved as it was: say what that is, with the reason.
    const now = r.ok ? null : await send({ type: "account:status" });
    post({ type: "account", ...(r.ok ? r.data : now?.ok ? now.data : { saved: false, sites: 0 }), error: r.ok ? undefined : r.error });
  } else if (msg.type === "outcomes") {
    // Reading employers' replies in Gmail: on, off, or look now. The answer comes back as an "outcomes" message.
    const r = msg.action === "on" || msg.action === "off" ? await send({ type: "outcomes:set", on: msg.action === "on" }) : await send({ type: msg.action === "scan" ? "outcomes:scan" : "outcomes:status" });
    const m = await send({ type: "mail:status" });
    post({ type: "outcomes", ...(r.ok ? r.data : { on: false, found: 0, lastError: r.error }), gmail: m.ok ? m.data.connected : false, gmailEmail: m.ok ? m.data.email : undefined });
  } else if (msg.type === "mail") {
    // Gmail from the app as well as the toolbar popup: status, connect (Google's window opens on the profile's
    // address) or disconnect. The service worker already takes these from the app's own pages.
    const r = await send({ type: msg.action === "connect" ? "mail:connect" : msg.action === "disconnect" ? "mail:disconnect" : "mail:status" });
    post({ type: "mail", connected: r.ok ? r.data.connected : false, email: r.ok ? r.data.email : undefined, error: r.ok ? undefined : r.error });
  } else if (msg.type === "dev:trace") {
    const r = await send({ type: "dev:trace", action: (msg.action as "on" | "off" | "read" | "clear") ?? "read" });
    post({ type: "dev:trace", ...(r.ok ? r.data : { on: false, entries: [], error: r.error }) });
  } else if (msg.type === "dev:reload") {
    const r = await send({ type: "dev:reload" });
    post({ type: "dev:reload", ok: r.ok && r.data });
  } else if (msg.type === "disconnect") {
    await send({ type: "disconnect" });
    post({ type: "status", version: VERSION, connected: false });
  }
});

// Progress pushed by the service worker while Autopilot runs, with the applications to show in the page's frames.
chrome.runtime.onMessage.addListener((m: { type?: string; running?: boolean; note?: string; here?: boolean; frame?: unknown; frames?: unknown; tabs?: unknown; away?: boolean }) => {
  if (m?.type === "kestrel:autopilot") post({ type: "autopilot", running: m.running, note: m.note, here: m.here, frame: m.frame ?? null, frames: m.frames ?? [], tabs: m.tabs ?? [], away: m.away });
});

post({ type: "ready", version: VERSION });
