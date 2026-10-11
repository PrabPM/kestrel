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
  const msg = ev.data as { source?: string; type?: string; token?: string; action?: string; password?: string };
  if (!msg || msg.source !== "kestrel-app") return;

  if (msg.type === "ping") {
    const s = await send({ type: "status" });
    post({ type: "status", version: VERSION, connected: s.ok && s.data.connected, email: s.ok ? s.data.email : undefined });
    const a = await send({ type: "autopilot:status" });
    if (a.ok) post({ type: "autopilot", ...a.data });
    const acct = await send({ type: "account:status" });
    if (acct.ok) post({ type: "account", ...acct.data });
  } else if (msg.type === "autopilot") {
    const a = await send({ type: msg.action === "stop" ? "autopilot:stop" : "autopilot:start" });
    post({ type: "autopilot", running: a.ok ? a.data.running : false, note: a.ok ? a.data.note : a.error });
  } else if (msg.type === "connect" && typeof msg.token === "string") {
    const r = await send({ type: "connect", token: msg.token, apiBase: location.origin });
    post({ type: "connected", ok: r.ok, error: r.ok ? undefined : r.error, email: r.ok ? r.data.email : undefined });
  } else if (msg.type === "account:set" && typeof msg.password === "string") {
    // The job-site password goes from the page straight into this browser's extension storage. It is not sent to the server.
    const r = msg.password ? await send({ type: "account:set", password: msg.password }) : await send({ type: "account:clear" });
    post({ type: "account", ...(r.ok ? r.data : { saved: false, sites: 0 }), error: r.ok ? undefined : r.error });
  } else if (msg.type === "disconnect") {
    await send({ type: "disconnect" });
    post({ type: "status", version: VERSION, connected: false });
  }
});

// Progress pushed by the service worker while Autopilot runs.
chrome.runtime.onMessage.addListener((m: { type?: string; running?: boolean; note?: string }) => {
  if (m?.type === "kestrel:autopilot") post({ type: "autopilot", running: m.running, note: m.note });
});

post({ type: "ready", version: VERSION });
