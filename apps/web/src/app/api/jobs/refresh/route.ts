import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { discover } from "@/lib/jobs/discovery";
import { ingest, startIngest } from "@/lib/jobs/ingest";

export const maxDuration = 300;

/**
 * Re-reads every employer board Kestrel knows. Signed-in users may trigger it; schedulers authenticate
 * with CRON_SECRET. It starts in the background and returns at once; ?wait=1 waits for it to finish, and
 * ?discover=1 first looks for more employers on every platform.
 */
export async function POST(req: Request) {
  const secret = process.env.CRON_SECRET;
  const viaCron = !!secret && req.headers.get("authorization") === `Bearer ${secret}`;
  if (!viaCron && !(await currentUser())) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const q = new URL(req.url).searchParams;
  if (q.get("discover") === "1") await discover();
  if (q.get("wait") === "1") return NextResponse.json(await ingest());
  return NextResponse.json(startIngest());
}
