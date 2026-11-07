import { createHash, randomBytes, scryptSync, timingSafeEqual } from "node:crypto";
import { and, eq, gt } from "drizzle-orm";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";
import { cache } from "react";
import { ProfileSchema } from "@kestrel/shared";
import { getDb, schema } from "./db";
import { autopilotSettings } from "./db/schema";

/**
 * Minimal first-party auth so the app runs with zero external services.
 * Before launch, swap for a managed provider (OAuth, MFA, breach detection);
 * everything else only depends on `currentUser()` / `userFromBearer()`.
 */
const COOKIE = "kestrel_session";
const SESSION_DAYS = 30;
const sha = (s: string) => createHash("sha256").update(s).digest("hex");

export type User = typeof schema.users.$inferSelect;

export function hashPassword(password: string): string {
  const salt = randomBytes(16);
  return `${salt.toString("hex")}:${scryptSync(password, salt, 64).toString("hex")}`;
}

export function verifyPassword(password: string, stored: string): boolean {
  const [salt, hash] = stored.split(":");
  if (!salt || !hash) return false;
  const want = Buffer.from(hash, "hex");
  const got = scryptSync(password, Buffer.from(salt, "hex"), 64);
  return want.length === got.length && timingSafeEqual(want, got);
}

export async function createSession(userId: string): Promise<void> {
  const token = randomBytes(32).toString("base64url");
  const expiresAt = new Date(Date.now() + SESSION_DAYS * 864e5);
  const db = await getDb();
  await db.insert(schema.sessions).values({ id: sha(token), userId, expiresAt });
  (await cookies()).set(COOKIE, token, { httpOnly: true, sameSite: "lax", secure: process.env.NODE_ENV === "production", path: "/", expires: expiresAt });
}

export async function destroySession(): Promise<void> {
  const jar = await cookies();
  const token = jar.get(COOKIE)?.value;
  if (token) await (await getDb()).delete(schema.sessions).where(eq(schema.sessions.id, sha(token)));
  jar.delete(COOKIE);
}

export const currentUser = cache(async (): Promise<User | null> => {
  const token = (await cookies()).get(COOKIE)?.value;
  if (!token) return null;
  const db = await getDb();
  const rows = await db
    .select({ user: schema.users })
    .from(schema.sessions)
    .innerJoin(schema.users, eq(schema.users.id, schema.sessions.userId))
    .where(and(eq(schema.sessions.id, sha(token)), gt(schema.sessions.expiresAt, new Date())))
    .limit(1);
  return rows[0] ? withProfile(rows[0].user) : null;
});

/** Profiles and Autopilot settings saved before a field existed are read back with that field's default. */
export const withProfile = (user: User): User => ({ ...user, profile: ProfileSchema.parse(user.profile), autopilot: autopilotSettings(user.autopilot) });

export async function requireUser(): Promise<User> {
  const user = await currentUser();
  if (!user) redirect("/login");
  return user;
}

/** Mint a token for the extension. Only its hash is stored; the raw value is shown to the client once. */
export async function mintApiToken(userId: string): Promise<string> {
  const token = `kst_${randomBytes(32).toString("base64url")}`;
  const db = await getDb();
  // One extension token per user keeps revocation simple: connecting again replaces the old one (and leaves personal tokens be).
  await db.delete(schema.apiTokens).where(and(eq(schema.apiTokens.userId, userId), eq(schema.apiTokens.label, EXTENSION_LABEL)));
  await db.insert(schema.apiTokens).values({ userId, tokenHash: sha(token), label: EXTENSION_LABEL });
  return token;
}

const EXTENSION_LABEL = "Chrome extension";

/** A token for the command line, the MCP server, or a script: as many as the candidate likes, each revocable. */
export async function mintPersonalToken(userId: string, label: string): Promise<string> {
  const token = `kst_${randomBytes(32).toString("base64url")}`;
  const db = await getDb();
  await db.insert(schema.apiTokens).values({ userId, tokenHash: sha(token), label: (label.trim() || "Personal token").slice(0, 60).replace(new RegExp(`^${EXTENSION_LABEL}$`), "Personal token") });
  return token;
}

export async function listTokens(userId: string) {
  const db = await getDb();
  return db.select({ id: schema.apiTokens.id, label: schema.apiTokens.label, createdAt: schema.apiTokens.createdAt, lastUsedAt: schema.apiTokens.lastUsedAt }).from(schema.apiTokens).where(eq(schema.apiTokens.userId, userId));
}

export async function revokeToken(userId: string, id: string): Promise<void> {
  const db = await getDb();
  await db.delete(schema.apiTokens).where(and(eq(schema.apiTokens.userId, userId), eq(schema.apiTokens.id, id)));
}

export async function userFromBearer(req: Request): Promise<User | null> {
  const m = /^Bearer (kst_[A-Za-z0-9_-]+)$/.exec(req.headers.get("authorization") || "");
  if (!m) return null;
  const db = await getDb();
  const rows = await db
    .select({ user: schema.users, tokenId: schema.apiTokens.id })
    .from(schema.apiTokens)
    .innerJoin(schema.users, eq(schema.users.id, schema.apiTokens.userId))
    .where(eq(schema.apiTokens.tokenHash, sha(m[1])))
    .limit(1);
  if (!rows[0]) return null;
  await db.update(schema.apiTokens).set({ lastUsedAt: new Date() }).where(eq(schema.apiTokens.id, rows[0].tokenId));
  return withProfile(rows[0].user);
}
