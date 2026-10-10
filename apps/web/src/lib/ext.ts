import { NextResponse } from "next/server";
import { userFromBearer, type User } from "./auth";

/** Wraps an extension API handler: bearer auth, JSON errors, no caching. */
export function ext<C = unknown>(handler: (user: User, req: Request, ctx: C) => Promise<unknown>) {
  return async (req: Request, ctx: C) => {
    const user = await userFromBearer(req);
    if (!user) return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
    try {
      const data = await handler(user, req, ctx);
      return data instanceof Response ? data : NextResponse.json(data, { headers: { "cache-control": "no-store" } });
    } catch (e) {
      const status = (e as { status?: number }).status ?? 500;
      if (status >= 500) console.error("[ext api]", e);
      return NextResponse.json({ error: e instanceof Error ? e.message : "Server error" }, { status });
    }
  };
}

export class HttpError extends Error {
  constructor(public status: number, message: string) { super(message); }
}
