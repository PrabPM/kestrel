import { NextResponse } from "next/server";
import { applyEvent, verifySignature } from "@/lib/billing";

/** Stripe's webhook: checkout.session.completed, customer.subscription.created/updated/deleted. */
export async function POST(req: Request) {
  const raw = await req.text();
  if (!verifySignature(raw, req.headers.get("stripe-signature") ?? "", process.env.STRIPE_WEBHOOK_SECRET ?? "")) return NextResponse.json({ error: "Bad signature" }, { status: 400 });
  const what = await applyEvent(JSON.parse(raw));
  return NextResponse.json({ ok: true, what });
}
