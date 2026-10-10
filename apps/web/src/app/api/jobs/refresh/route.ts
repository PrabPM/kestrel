import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { ingest } from "@/lib/jobs/ingest";

export const maxDuration = 300;

/** Re-reads every employer board. Signed-in users may trigger it; schedulers authenticate with CRON_SECRET. */
export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET;
  const viaCron = !!secret && req.headers.get("authorization") === `Bearer ${secret}`;
  if (!viaCron && !(await currentUser())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  return NextResponse.json(await ingest());
}
