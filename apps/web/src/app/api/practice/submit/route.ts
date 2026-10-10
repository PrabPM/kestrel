import { NextResponse } from "next/server";
import { getDb, schema } from "@/lib/db";

/**
 * The practice employer's "ATS". Applications to practice postings land here so
 * the full apply pipeline — including Submit — can be exercised without sending
 * anything to a real company.
 */
export async function POST(req: Request) {
  // Unauthenticated by design (it stands in for a third-party employer), so keep it small and cheap.
  if (Number(req.headers.get("content-length") || 0) > 64_000) return NextResponse.json({ error: "Too large" }, { status: 413 });
  const body = (await req.json().catch(() => null)) as { jobId?: string; form?: string; payload?: Record<string, unknown> } | null;
  if (!body?.payload || typeof body.payload !== "object") return NextResponse.json({ error: "Bad submission" }, { status: 400 });
  const db = await getDb();
  const [row] = await db.insert(schema.practiceSubmissions).values({ jobId: String(body.jobId || ""), form: String(body.form || "unknown"), payload: body.payload }).returning({ id: schema.practiceSubmissions.id });
  return NextResponse.json({ ok: true, id: row.id });
}
