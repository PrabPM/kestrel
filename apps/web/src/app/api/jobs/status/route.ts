import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { boardCounts, discoveryStatus } from "@/lib/jobs/discovery";
import { ingestProgressAnywhere } from "@/lib/jobs/ingest";
import { RATE_MODEL, rateProgress, raterFor } from "@/lib/jobs/rate";

/** How far a refresh and a discovery run have got, for the Roles page to follow. */
export async function GET() {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const rating = { ...rateProgress(user.id), available: !!raterFor(user), model: RATE_MODEL() };
  return NextResponse.json({ ingest: await ingestProgressAnywhere(), discovery: discoveryStatus(), boards: await boardCounts(), rating }, { headers: { "cache-control": "no-store" } });
}
