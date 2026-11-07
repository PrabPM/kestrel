import { requireUser } from "@/lib/auth";
import { billingReady, effectivePlan } from "@/lib/billing";
import { PLANS, PRICING, remaining } from "@/lib/plans";

export const metadata = { title: "Plan" };

export default async function Billing({ searchParams }: { searchParams: Promise<{ paid?: string; error?: string }> }) {
  const user = await requireUser();
  const sp = await searchParams;
  const plan = effectivePlan(user);
  const left = { draft: await remaining(user, "draft"), agent: await remaining(user, "agent"), rate: await remaining(user, "rate") };
  const f = PLANS.free.weekly;
  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="display text-4xl">Your plan: {PLANS[plan].name}</h1>
        {plan === "pro" && user.planUntil ? <p className="mt-1 text-mute">Pro until {user.planUntil.toLocaleDateString()}.</p> : null}
        {sp.paid ? <p className="mt-2 chip chip-moss">Thank you. Pro is on as soon as Stripe confirms (usually seconds).</p> : null}
        {sp.error ? <p className="mt-2 chip chip-amber">{sp.error}</p> : null}
      </div>
      <div className="card p-5 text-sm">
        <p className="font-semibold">Free, every week</p>
        <p className="mt-1 text-mute">{f.agent} applications worked by the AI agent · {f.draft} drafted answers · {f.rate} roles rated by AI · {f.tailor} tailored resumes. Autofill, Autopilot, the feed and the tracker are free and unlimited.</p>
        {plan === "free" ? <p className="mt-2">Left this week: {left.agent} agent applications, {left.draft} drafts, {left.rate} AI ratings.</p> : <p className="mt-2">Pro: no weekly limits.</p>}
      </div>
      {billingReady() ? (
        plan === "pro" && user.stripeCustomerId ? (
          <form action="/api/billing/portal" method="post"><button className="btn">Manage or cancel</button></form>
        ) : (
          <div className="grid gap-3 sm:grid-cols-3">
            {PRICING.map((p) => (
              <form key={p.id} action="/api/billing/checkout" method="post" className="card p-4">
                <input type="hidden" name="price" value={p.id} />
                <p className="display text-3xl">${p.price}</p>
                <p className="text-sm text-mute">{p.label} · {p.cadence}</p>
                <button className="btn btn-primary btn-sm mt-3" data-testid={`buy-${p.id}`}>Choose</button>
              </form>
            ))}
          </div>
        )
      ) : <p className="text-sm text-mute">Payments are not set up on this server (see docs/hosting.md, Stripe).</p>}
    </div>
  );
}
