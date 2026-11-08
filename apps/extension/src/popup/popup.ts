import { send } from "../messages";

const app = document.getElementById("app")!;
const el = (tag: string, text: string, cls = "", onClick?: () => void) => {
  const n = document.createElement(tag);
  n.textContent = text;
  if (cls) n.className = cls;
  if (onClick) n.addEventListener("click", onClick);
  return n;
};

/** Open the panel on the current tab — injecting first if this is a site we do not run on automatically. */
async function fillHere() {
  const [tab] = await chrome.tabs.query({ active: true, currentWindow: true });
  if (!tab?.id) return;
  const ping = () => chrome.tabs.sendMessage(tab.id!, { type: "kestrel:open" }).then(() => true, () => false);
  if (!(await ping())) {
    // activeTab grants this one tab after the user's click; nothing is injected anywhere else.
    await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ["inpage.js"], world: "MAIN" }).catch(() => {});
    await chrome.scripting.executeScript({ target: { tabId: tab.id, allFrames: true }, files: ["content.js"] });
    await ping();
  }
  window.close();
}

async function render() {
  const s = await send({ type: "status" });
  app.replaceChildren();
  if (!s.ok || !s.data.connected) {
    app.append(
      el("p", "Connect the extension to your Kestrel account to start filling applications."),
      el("button", "Connect Kestrel", "primary", () => void send({ type: "openApp", path: "/app/extension" })),
    );
    return;
  }
  app.append(
    el("p", `Connected as ${s.data.email ?? "your account"}`),
    el("button", "Fill this page", "primary", () => void fillHere()),
    el("button", "Open dashboard", "", () => void send({ type: "openApp", path: "/app" })),
    el("p", "Kestrel opens by itself on supported application pages. Use “Fill this page” anywhere else.", "mute"),
  );
  // The password for accounts on employers' sites: kept in this browser, never sent to Kestrel.
  const acct = await send({ type: "account:status" });
  const saved = acct.ok && acct.data.saved;
  const box = document.createElement("input");
  Object.assign(box, { type: "password", autocomplete: "new-password", placeholder: saved ? "Replace the saved password" : "Job-site password" });
  box.setAttribute("data-testid", "account-password");
  const note = el("p", saved ? `A job-site password is saved in this browser${acct.ok && acct.data.sites ? ` (used on ${acct.data.sites} site${acct.data.sites === 1 ? "" : "s"})` : ""}.` : "No job-site password saved. Kestrel needs one to sign in to employers' sites for you.", "mute");
  app.append(
    el("h2", "Employer-site accounts"), note, box,
    el("button", saved ? "Replace" : "Save in this browser", "", async () => { if (!box.value) return; await send({ type: "account:set", password: box.value }); void render(); }),
    ...(saved ? [el("button", "Remove saved password", "link", async () => { await send({ type: "account:clear" }); void render(); })] : []),
  );
  // An older password, for accounts made under it long ago (17 Workday sites turned the job-site password down, 8 Nov 2026).
  if (saved) {
    const older = acct.data.fallback;
    const box2 = document.createElement("input");
    Object.assign(box2, { type: "password", autocomplete: "new-password", placeholder: older ? "Replace the older password" : "Older password (optional)" });
    box2.setAttribute("data-testid", "account-fallback");
    const said = el("p", "", "mute");
    const set = async (fallback: string) => { const r = await send({ type: "account:set", fallback }); if (r.ok) void render(); else said.textContent = r.error; };
    app.append(
      el("p", `${older ? `An older password is saved too${acct.data.fallbackSites ? ` (it got through on ${acct.data.fallbackSites} site${acct.data.fallbackSites === 1 ? "" : "s"})` : ""}.` : "Accounts made long ago with another password? Save that one too."} Kestrel tries it once per site, on the site's sign-in, where the job-site password was turned down on an account that already existed (and first there, once it has got in). Never for a new account.`, "mute"),
      box2,
      el("button", older ? "Replace older password" : "Save older password", "", () => { if (box2.value) void set(box2.value); }),
      ...(older ? [el("button", "Remove older password", "link", () => void set(""))] : []),
      said,
    );
  }
  await gmailSection();
  app.append(el("button", "Disconnect", "link", async () => { await send({ type: "disconnect" }); void render(); }));
}

/**
 * Gmail, read-only: the confirmation email an employer's site sends when Kestrel creates the candidate's
 * account there (Workday's link, Oracle's code). Connected here, by the candidate, through Google's window.
 */
async function gmailSection() {
  const r = await send({ type: "mail:status" });
  if (!r.ok) return;
  const m = r.data;
  const why = el("p", "Kestrel can read the confirmation email an employer's site sends when it creates your account there (Workday's link, Oracle's code), so it does not stop and wait for you. Read-only; only messages that arrive while it waits, from that site; nothing is sent to Kestrel's servers.", "mute");
  const err = el("p", "", "mute");
  err.setAttribute("data-testid", "gmail-error");
  const fail = (e: string) => { err.textContent = e; };
  app.append(el("h2", "Verification emails"));
  if (m.connected) {
    const ok = el("p", `Reading verification emails from ${m.email}.`);
    ok.setAttribute("data-testid", "gmail-status");
    const out = el("div", "", "mute");
    out.setAttribute("data-testid", "gmail-check");
    const test = el("button", "Check Gmail", "", async () => {
      out.textContent = "Reading your recent verification emails…";
      const c = await send({ type: "mail:check" });
      if (!c.ok) { out.textContent = c.error; return; }
      out.replaceChildren(el("p", c.data.found.length ? `Recent verification emails in ${c.data.email}, and what Kestrel would use from each (nothing is opened or typed):` : `No verification emails from the last year in ${c.data.email}.`, "mute"),
        ...c.data.found.map((f) => el("p", `${new Date(f.date).toLocaleDateString()} · ${f.from}: ${f.what}`, "mute")));
    });
    app.append(ok, test, out, el("button", "Disconnect Gmail", "link", async () => { await send({ type: "mail:disconnect" }); void render(); }));
    return;
  }
  app.append(why);
  if (!m.clientId) {
    const box = document.createElement("input");
    Object.assign(box, { type: "text", placeholder: "Google OAuth client ID" });
    box.setAttribute("data-testid", "gmail-client-id");
    box.style.cssText = "width:100%;box-sizing:border-box;padding:8px 10px;border-radius:9px;border:1px solid var(--line);font:inherit;background:#fff";
    const uri = el("p", `First, a Google OAuth client ID (type “Web application”) with this authorised redirect URI: ${m.redirectUri}`, "mute");
    uri.style.wordBreak = "break-all";
    app.append(uri, box, el("button", "Save client ID", "", async () => {
      const s2 = await send({ type: "mail:clientId", clientId: box.value });
      if (!s2.ok) return fail(s2.error);
      void render();
    }), err);
    return;
  }
  const go = el("button", "Connect Gmail", "", async () => {
    err.textContent = "Google's window is open…";
    const c = await send({ type: "mail:connect" });
    if (!c.ok) return fail(c.error);
    void render();
  });
  go.setAttribute("data-testid", "gmail-connect");
  app.append(go, err);
}

void render();
