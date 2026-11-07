import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { runBench } from "@/lib/agent/bench";

/** Runs the application agent on the sample application (lib/agent/bench.ts) and says what it did. */
export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const allowConsent = new URL(req.url).searchParams.get("consent") === "1";
  return NextResponse.json(await runBench(user, { allowConsent }));
}
export const maxDuration = 300;
