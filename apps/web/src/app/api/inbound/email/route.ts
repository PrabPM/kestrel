import { timingSafeEqual } from "node:crypto";
import { NextResponse } from "next/server";
import { parseInbound, receive } from "@/lib/outcomes";

/**
 * Inbound mail webhook (Postmark, Mailgun, SendGrid, or plain JSON): mail the candidate forwards to their
 * Kestrel address. Protected by KESTREL_INBOUND_SECRET, given as ?key=… or as the basic-auth password.
 */
export async function POST(req: Request) {
  const secret = process.env.KESTREL_INBOUND_SECRET || "";
  const url = new URL(req.url);
  const basic = /^Basic (.+)$/i.exec(req.headers.get("authorization") ?? "")?.[1];
  const given = url.searchParams.get("key") || (basic ? Buffer.from(basic, "base64").toString().split(":").slice(1).join(":") : "");
  const ok = !!secret && given.length === secret.length && timingSafeEqual(Buffer.from(given), Buffer.from(secret));
  if (!ok) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  const type = req.headers.get("content-type") ?? "";
  const body: Record<string, unknown> = type.includes("application/json") ? await req.json() : Object.fromEntries([...(await req.formData()).entries()].map(([k, v]) => [k, typeof v === "string" ? v : ""]));
  const r = await receive(parseInbound(body));
  // 200 either way: a provider retries anything else, and mail for no one is not worth retrying.
  return NextResponse.json({ ok: true, delivered: !!r.user, kind: r.kind, matched: !!r.matched });
}
