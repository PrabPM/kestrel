import { createHash, randomBytes } from "node:crypto";
import { and, count, eq, gt, isNull } from "drizzle-orm";
import { headers } from "next/headers";
import { getDb, schema } from "./db";
import { sendMail } from "./mailer";

/**
 * What a public sign-up needs beyond a password: proof of the email address, a way back in, and a brake on
 * guessing. Links carry a random token; only its hash is stored, and each works once.
 */
const sha = (s: string) => createHash("sha256").update(s).digest("hex");
export const appUrl = () => (process.env.KESTREL_PUBLIC_URL || "http://localhost:3000").replace(/\/$/, "");
export const hosted = () => process.env.KESTREL_HOSTED === "1";

export async function issueToken(userId: string, purpose: "verify" | "reset"): Promise<string> {
  const token = randomBytes(32).toString("base64url");
  const db = await getDb();
  // A new link replaces any earlier one for the same purpose.
  await db.delete(schema.authTokens).where(and(eq(schema.authTokens.userId, userId), eq(schema.authTokens.purpose, purpose)));
  await db.insert(schema.authTokens).values({ id: sha(token), userId, purpose, expiresAt: new Date(Date.now() + (purpose === "verify" ? 7 * 864e5 : 3600_000)) });
  return token;
}

/** Uses a link's token: the account it is for, or null if it is unknown, used or expired. */
export async function redeem(token: string, purpose: "verify" | "reset"): Promise<string | null> {
  const db = await getDb();
  const [row] = await db.update(schema.authTokens).set({ usedAt: new Date() })
    .where(and(eq(schema.authTokens.id, sha(token)), eq(schema.authTokens.purpose, purpose), isNull(schema.authTokens.usedAt), gt(schema.authTokens.expiresAt, new Date())))
    .returning({ userId: schema.authTokens.userId });
  return row?.userId ?? null;
}

export async function sendVerification(user: { id: string; email: string }): Promise<void> {
  const token = await issueToken(user.id, "verify");
  await sendMail({ to: user.email, subject: "Confirm your email for Kestrel", text: `Confirm this is your address, so Kestrel can run applications for you:\n\n${appUrl()}/verify?token=${token}\n\nThe link works once and for seven days. If you did not sign up for Kestrel, ignore this email.` });
}

export async function sendReset(user: { id: string; email: string }): Promise<void> {
  const token = await issueToken(user.id, "reset");
  await sendMail({ to: user.email, subject: "Reset your Kestrel password", text: `Choose a new password here:\n\n${appUrl()}/reset?token=${token}\n\nThe link works once and for one hour. If you did not ask for this, ignore this email: your password has not changed.` });
}

export async function clientIp(): Promise<string> {
  try {
    const h = await headers();
    return (h.get("x-forwarded-for")?.split(",")[0] ?? h.get("x-real-ip") ?? "local").trim();
  } catch { return "local"; }
}

/** Has this key (an email, an address) failed too often lately? */
export async function limited(key: string, max: number, windowMs: number): Promise<boolean> {
  const db = await getDb();
  const [row] = await db.select({ n: count() }).from(schema.authAttempts).where(and(eq(schema.authAttempts.key, key), gt(schema.authAttempts.createdAt, new Date(Date.now() - windowMs))));
  return (row?.n ?? 0) >= max;
}

export async function attempt(...keys: string[]): Promise<void> {
  const db = await getDb();
  await db.insert(schema.authAttempts).values(keys.map((key) => ({ key })));
}

export async function forgetAttempts(key: string): Promise<void> {
  await (await getDb()).delete(schema.authAttempts).where(eq(schema.authAttempts.key, key));
}
