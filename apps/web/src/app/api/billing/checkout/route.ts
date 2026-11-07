import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { checkoutUrl, type PriceId } from "@/lib/billing";
import { PRICING } from "@/lib/plans";
import { appUrl } from "@/lib/security";

export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return NextResponse.redirect(`${appUrl()}/login`, 303);
  const price = String((await req.formData()).get("price")) as PriceId;
  if (!PRICING.some((p) => p.id === price)) return NextResponse.json({ error: "Unknown price" }, { status: 400 });
  try { return NextResponse.redirect(await checkoutUrl(user, price, appUrl()), 303); }
  catch (e) { return NextResponse.redirect(`${appUrl()}/app/billing?error=${encodeURIComponent(e instanceof Error ? e.message : "Checkout failed")}`, 303); }
}
