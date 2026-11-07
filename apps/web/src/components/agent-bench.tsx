"use client";
import { useState } from "react";
import type { BenchResult } from "@/lib/agent/bench";

export function AgentBench({ model }: { model: string }) {
  const [busy, setBusy] = useState(false);
  const [consent, setConsent] = useState(false);
  const [r, setR] = useState<BenchResult | null>(null);
  async function run() {
    setBusy(true); setR(null);
    try { setR(await (await fetch(`/api/agent/bench${consent ? "?consent=1" : ""}`, { method: "POST" })).json()); }
    catch (e) { setR({ model, rounds: 0, answers: [], log: [], usage: { input: 0, output: 0 }, seconds: 0, error: e instanceof Error ? e.message : "failed" }); }
    setBusy(false);
  }
  return (
    <div className="mt-6 space-y-5" data-testid="agent-bench">
      <div className="flex flex-wrap items-center gap-4">
        <button className="btn btn-primary" disabled={busy} onClick={run} data-testid="agent-run">{busy ? "The agent is working…" : "Run the agent on the sample"}</button>
        <label className="flex items-center gap-2 text-sm"><input type="checkbox" checked={consent} onChange={(e) => setConsent(e.target.checked)} /> Allow it to tick acknowledgements</label>
        <span className="text-sm text-mute">Model: {model}</span>
      </div>
      {r?.error ? <p className="chip chip-amber" data-testid="agent-error">{r.error}</p> : null}
      {r && !r.error ? (
        <>
          <p className="text-sm text-mute" data-testid="agent-summary">{r.model} · {r.rounds} round{r.rounds === 1 ? "" : "s"} · {r.seconds}s · {r.usage.input.toLocaleString()} tokens in, {r.usage.output.toLocaleString()} out</p>
          <ul className="space-y-3">
            {r.answers.map((a) => (
              <li key={a.uid} className="card p-4" data-answer={a.uid}>
                <p className="font-semibold">{a.label}</p>
                {a.answer ? <p className="mt-1 whitespace-pre-wrap text-sm">{a.answer}</p> : <p className="mt-1 text-sm text-mute">Left for you{a.left ? `: ${a.left}` : ""}</p>}
              </li>
            ))}
          </ul>
          <details className="card p-4 text-sm">
            <summary className="cursor-pointer font-semibold">What it did, step by step ({r.log.length} tool calls)</summary>
            <ol className="mt-3 space-y-2">
              {r.log.map((l, i) => <li key={i} data-tool={l.tool}><code className="font-semibold">{l.tool}</code> <code className="text-mute">{JSON.stringify(l.args).slice(0, 200)}</code><div className="text-xs text-mute">{l.result.slice(0, 300)}</div></li>)}
            </ol>
          </details>
        </>
      ) : null}
    </div>
  );
}
