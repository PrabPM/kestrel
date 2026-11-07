// A stand-in for a hosted model, speaking the OpenAI-compatible chat protocol with tool calls (what DeepSeek,
// OpenRouter and Ollama speak). It follows a fixed, grounded policy so the application agent can be run end to
// end without network access: look up the profile, answer each open field from it, then finish.
//   node e2e/fake-model.mjs [port] [log]
import { createServer } from "node:http";
import { appendFileSync, writeFileSync } from "node:fs";

const port = Number(process.argv[2] || 4555);
const log = process.argv[3] || "/tmp/fake-model.log";
writeFileSync(log, "");
let n = 0;

function policy(messages) {
  const tool = (name, args) => ({ id: `call_${++n}`, type: "function", function: { name, arguments: JSON.stringify(args) } });
  const profileMsg = messages.find((m) => m.role === "tool" && typeof m.content === "string" && m.content.startsWith('{"basics"'));
  if (!profileMsg) return [tool("get_profile", {})];
  const p = JSON.parse(profileMsg.content);
  const pageMsg = [...messages].reverse().find((m) => m.role === "user" && /Open fields/.test(m.content));
  const consentOk = /may be ticked: yes/.test(pageMsg.content);
  const open = pageMsg.content.split("\n").filter((l) => l.startsWith("{")).map((l) => JSON.parse(l));
  const done = new Set(messages.filter((m) => m.role === "assistant" && m.tool_calls).flatMap((m) => m.tool_calls.map((c) => JSON.parse(c.function.arguments).uid)).filter(Boolean));
  const exp = p.experience?.[0] ?? {};
  const bullets = (p.experience ?? []).flatMap((e) => e.bullets ?? []);
  const numbered = bullets.sort((a, b) => (b.match(/\d/g)?.length ?? 0) - (a.match(/\d/g)?.length ?? 0))[0] ?? "";
  const calls = [];
  for (const f of open) {
    if (done.has(f.uid) || f.sensitive || ["filled", "kept"].includes(f.status)) continue;
    if (f.consent) { if (consentOk) calls.push(f.kind === "checkbox" ? tool("check", { uid: f.uid, checked: true }) : tool("fill", { uid: f.uid, value: f.options?.[0] ?? "Yes" })); continue; }
    if (f.options?.length) {
      const pick = f.options.find((o) => /website|career|job board|linkedin/i.test(o) && /hear|source|find/i.test(f.label)) ?? f.options.find((o) => !/^(select|choose|--)/i.test(o));
      calls.push(pick ? tool("fill", { uid: f.uid, value: pick }) : tool("leave_for_candidate", { uid: f.uid, reason: "No option fits" }));
    } else if (f.kind === "checkbox") calls.push(tool("leave_for_candidate", { uid: f.uid, reason: "Not settled by the record" }));
    else if (/years/i.test(f.label) && p.extras?.yearsExperience) calls.push(tool("fill", { uid: f.uid, value: String(p.extras.yearsExperience) }));
    else if (/why|interest|motivat/i.test(f.label)) calls.push(tool("fill", { uid: f.uid, value: `I want this role because it continues my work at ${exp.company} as ${exp.title}.` }));
    else if (/proud|achievement|accomplish|example|describe|tell us/i.test(f.label)) calls.push(tool("fill", { uid: f.uid, value: numbered }));
    else calls.push(tool("leave_for_candidate", { uid: f.uid, reason: "The record does not settle this" }));
  }
  return calls.length ? calls : [tool("finish", { summary: `Answered ${done.size} questions.` })];
}

createServer((req, res) => {
  let body = "";
  req.on("data", (d) => (body += d));
  req.on("end", () => {
    if (req.method !== "POST" || !req.url.endsWith("/chat/completions")) { res.writeHead(404).end(); return; }
    const b = JSON.parse(body);
    const calls = policy(b.messages);
    const results = b.messages.filter((m) => m.role === "tool").slice(-calls.length - 6).map((m) => m.content.slice(0, 160));
    appendFileSync(log, JSON.stringify({ model: b.model, tools: b.tools.map((t) => t.function.name), calls: calls.map((c) => [c.function.name, JSON.parse(c.function.arguments)]), lastResults: results }) + "\n");
    res.writeHead(200, { "content-type": "application/json" }).end(JSON.stringify({ choices: [{ message: { role: "assistant", content: null, tool_calls: calls }, finish_reason: "tool_calls" }], usage: { prompt_tokens: 1000, completion_tokens: 50 } }));
  });
}).listen(port, () => console.log(`fake model on :${port}`));
