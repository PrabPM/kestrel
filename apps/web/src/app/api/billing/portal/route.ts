import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { portalUrl } from "@/lib/billing";
import { appUrl } from "@/lib/security";

export async function POST() {
  const user = await currentUser();
  if (!user) return NextResponse.redirect(`${appUrl()}/login`, 303);
  try { return NextResponse.redirect(await portalUrl(user, appUrl()), 303); }
  catch (e) { return NextResponse.redirect(`${appUrl()}/app/billing?error=${encodeURIComponent(e instanceof Error ? e.message : "Could not open billing")}`, 303); }
}
