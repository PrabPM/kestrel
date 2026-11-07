import { NextResponse } from "next/server";
import { currentUser } from "@/lib/auth";
import { isOwner } from "@/lib/llm";
import { captureOf } from "@/lib/reliability";

/** The form as Kestrel saw it on a run that did not go through, as JSON to fix a driver from. The operator may read any. */
export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const { id } = await ctx.params;
  const hit = await captureOf(id, isOwner(user.email) ? null : user.id);
  if (!hit) return NextResponse.json({ error: "No such run" }, { status: 404 });
  return new NextResponse(JSON.stringify(hit, null, 2), { headers: { "content-type": "application/json", "content-disposition": `attachment; filename="kestrel-capture-${id}.json"` } });
}
