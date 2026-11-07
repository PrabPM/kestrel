import { requireUser } from "@/lib/auth";
import { agentFor } from "@/lib/agent/harness";
import { SAMPLE_JOB } from "@/lib/agent/bench";
import { AgentBench } from "@/components/agent-bench";

export const metadata = { title: "Agent" };

export default async function Agent() {
  const user = await requireUser();
  const who = agentFor(user);
  return (
    <div className="max-w-4xl">
      <h1 className="display text-4xl">Application agent</h1>
      <p className="mt-2 text-mute">
        Try the agent on a sample application ({SAMPLE_JOB.title} at {SAMPLE_JOB.company}) before it works on real ones. It reads your profile,
        resume, story bank and past answers, answers what they settle, and leaves the rest. The sample includes questions it must leave alone
        (sponsorship, a privacy notice) and one your record cannot answer.
      </p>
      {"error" in who ? <p className="mt-4 chip chip-amber">{who.error}</p> : <AgentBench model={`${who.preset}: ${who.provider.model}`} />}
    </div>
  );
}
