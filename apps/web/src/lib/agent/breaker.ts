import { ProviderError } from "./providers";

/**
 * The model's service said no for a reason waiting will not fix (no credit left, a key it rejects): for ten minutes every
 * agent step fails at once with that, rather than each page of every run waiting on the same refusal. One server process.
 */
const BREAK_FOR = 10 * 60_000;
const open = new Map<string, { until: number; message: string }>();

export function trip(userId: string, e: unknown): void {
  if (e instanceof ProviderError && (e.kind === "billing" || e.kind === "auth")) open.set(userId, { until: Date.now() + BREAK_FOR, message: e.message });
}

/** Why steps fail fast for this user right now, or null. */
export function broken(userId: string): string | null {
  const b = open.get(userId);
  if (!b) return null;
  if (b.until <= Date.now()) { open.delete(userId); return null; }
  return b.message;
}

export function resetBreaker(): void { open.clear(); }
