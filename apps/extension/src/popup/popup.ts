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
    el("button", "Disconnect", "link", async () => { await send({ type: "disconnect" }); void render(); }),
  );
}

void render();
