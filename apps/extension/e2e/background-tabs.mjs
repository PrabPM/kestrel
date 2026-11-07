// Autopilot in a real Chromium, driven over the DevTools protocol only, so the tabs Autopilot opens behind the
// app are hidden and throttled the way they are in a person's Chrome. Playwright cannot show this: it turns
// background throttling off and reports every page it attaches to as visible, so the e2e suites pass on forms
// that crawl, or time out, in real use (this is how a multi-step form timed out on the owner's Mac).
//
// Needs the app running (npm run dev, with practice postings loaded: Roles → Refresh once) and a built extension
// (npm run build:ext). Queues the practice postings for the account, starts Autopilot, and reports each run.
//   xvfb-run -a node e2e/background-tabs.mjs <chromium> <extension dist> <email> <password>     (MINUTES=10)
// Expect every run to settle (ready / needs_you) in a few minutes. A run still "running" near the limit is the bug.
import { spawn } from "node:child_process";
import { mkdtempSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

const [chrome, dist, email, password] = process.argv.slice(2);
const APP = process.env.KESTREL_APP || "http://localhost:3000";
const port = 9333;
const proc = spawn(chrome, [
  `--user-data-dir=${mkdtempSync(join(tmpdir(), "hidden-"))}`, `--remote-debugging-port=${port}`, "--no-first-run", "--no-default-browser-check", ...(process.getuid?.() === 0 ? ["--no-sandbox"] : []),
  `--disable-extensions-except=${dist}`, `--load-extension=${dist}`, "--window-size=1400,1000", "about:blank",
], { stdio: "ignore" });
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
let targets;
for (let i = 0; i < 40; i++) { try { targets = await (await fetch(`http://127.0.0.1:${port}/json`)).json(); if (targets.some((t) => t.type === "page")) break; } catch {} await sleep(500); }
const pageT = targets.find((t) => t.type === "page");
const ws = new WebSocket(pageT.webSocketDebuggerUrl);
await new Promise((r) => ws.addEventListener("open", r, { once: true }));
let id = 0; const waiting = new Map();
ws.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id && waiting.has(m.id)) { waiting.get(m.id)(m); waiting.delete(m.id); } });
const cdp = (method, params = {}) => new Promise((r) => { const n = ++id; waiting.set(n, r); ws.send(JSON.stringify({ id: n, method, params })); });
const js = async (expr) => (await cdp("Runtime.evaluate", { expression: expr, awaitPromise: true, returnByValue: true })).result?.result?.value;
const go = async (url) => { await cdp("Page.navigate", { url }); await sleep(2500); for (let i = 0; i < 30 && (await js("document.readyState")) !== "complete"; i++) await sleep(300); };
await cdp("Page.enable"); await cdp("Runtime.enable");

await go(`${APP}/login`);
await js(`(() => { const set = (el, v) => { Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set.call(el, v); el.dispatchEvent(new Event("input", { bubbles: true })); };
  set(document.querySelector("input[type=email],input[name=email]"), ${JSON.stringify(email)}); set(document.querySelector("input[type=password]"), ${JSON.stringify(password)});
  [...document.querySelectorAll("button")].find((b) => /sign in|log in/i.test(b.textContent)).click(); return true; })()`);
await sleep(4000);
console.log("after login:", await js("location.pathname"));
await js(`fetch("/api/jobs/refresh", { method: "POST" }).then((r) => r.status)`);
await sleep(5000);
await go(`${APP}/app/extension`);
await sleep(1500);
await js(`document.querySelector("[data-testid=ext-connect]")?.click(), true`);
for (let i = 0; i < 30 && !(await js(`!!document.querySelector("[data-testid=ext-connected]")`)); i++) await sleep(500);
console.log("connected:", await js(`document.querySelector("[data-testid=ext-connected]")?.innerText`));
await go(`${APP}/app/autopilot`);
await js(`document.querySelector("[data-testid=queue-practice]")?.click(), true`);
await sleep(3000);
await go(`${APP}/app/autopilot`);
const states = () => js(`JSON.stringify(Object.fromEntries([...document.querySelectorAll("[data-run]")].map((e) => [e.getAttribute("data-run").split(":").pop(), e.getAttribute("data-state")])))`);
console.log("queued:", await states());
await js(`window.postMessage({ source: "kestrel-app", type: "autopilot", action: "start" }, location.origin), true`);
const t0 = Date.now();
const limit = Number(process.env.MINUTES || 10) * 60_000;
let last = "";
while (Date.now() - t0 < limit) {
  await sleep(15_000);
  await go(`${APP}/app/autopilot`);
  const s = await states();
  const tabs = (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter((t) => t.type === "page").map((t) => t.url.replace(APP, "").slice(0, 60));
  console.log(`${Math.round((Date.now() - t0) / 1000)}s`, s, tabs.join(" | "));
  last = s;
  for (const t of (await (await fetch(`http://127.0.0.1:${port}/json`)).json()).filter((t) => t.type === "page" && /practice/.test(t.url))) {
    const w = new WebSocket(t.webSocketDebuggerUrl);
    await new Promise((r) => w.addEventListener("open", r, { once: true }));
    const out = await new Promise((r) => { w.addEventListener("message", (e) => { const m = JSON.parse(e.data); if (m.id === 1) r(m.result?.result?.value); }); w.send(JSON.stringify({ id: 1, method: "Runtime.evaluate", params: { returnByValue: true, expression: `(() => { const host = [...document.querySelectorAll("*")].find((e) => e.shadowRoot && e.shadowRoot.querySelector(".root")); return JSON.stringify({ vis: document.visibilityState, filled: document.querySelectorAll("[data-kestrel-status=filled]").length, step: (document.querySelector("[aria-current=step],.active,h2")||{}).textContent?.slice(0,40), panel: host ? (host.shadowRoot.querySelector(".root")?.innerText ?? "").replace(/\\s+/g, " ").slice(0, 300) : null }); })()` } })); setTimeout(() => r("timeout"), 5000); });
    console.log("   tab", t.url.replace(APP, "").slice(0, 50), out);
    w.close();
  }
  const parsed = JSON.parse(s || "{}");
  if (!Object.values(parsed).length) { console.log("nothing queued"); break; }
  if (Object.values(parsed).every((x) => x !== "queued" && x !== "running")) break;
}
console.log("reasons:", await js(`[...document.querySelectorAll("[data-run]")].map((e) => e.innerText.replace(/\\s+/g, " ").slice(0, 160)).join("\\n")`));
proc.kill();
process.exit(0);
