import { eq } from "drizzle-orm";
import { NextResponse } from "next/server";
import { getDb, schema } from "@/lib/db";
import { appUrl, redeem } from "@/lib/security";

/** The link in the "confirm your email" message. */
export async function GET(req: Request) {
  const userId = await redeem(new URL(req.url).searchParams.get("token") ?? "", "verify");
  if (userId) await (await getDb()).update(schema.users).set({ emailVerifiedAt: new Date() }).where(eq(schema.users.id, userId));
  return NextResponse.redirect(`${appUrl()}/app/jobs?${userId ? "verified=1" : "verify=expired"}`);
}
