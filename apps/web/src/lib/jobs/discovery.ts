import { and, eq, isNull, lt, ne, or, sql } from "drizzle-orm";
import { getDb, schema } from "../db";
import { CRAWL_PATTERNS, PUBLIC_LISTS, boardKey, boardsFromUrls, crawlQuery, crawlUrls, urlsIn, type BoardRef } from "./boards";
import { BOARDS, type Source } from "./sources";

/**
 * Finding employers by platform. Kestrel reads every board it knows on Workday, iCIMS, Greenhouse,
 * Oracle and the rest; this is how it comes to know them:
 *   - the starting list in sources.ts (origin "seed");
 *   - public, regularly updated lists of postings that link to employers' own systems ("list");
 *   - the Common Crawl index of every address ever crawled on each system's hosts ("crawl"): read a page
 *     at a time, politely, and resumed where it stopped, so over a few runs it covers every board there is;
 *   - any posting address the candidate queues, applies to or saves ("seen").
 * Nothing here decides what the candidate sees: every board found is read in full on the next refresh,
 * and their own preferences filter the feed.
 */

const UA = "Mozilla/5.0 (compatible; KestrelJobs/0.1; +job discovery from public employer boards)";
const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));

/** Adds boards Kestrel did not know. Returns how many were new. */
export async function registerBoards(refs: BoardRef[], origin: "seed" | "list" | "crawl" | "seen"): Promise<number> {
  if (!refs.length) return 0;
  const db = await getDb();
  // The same employer under another spelling (case) is the same board.
  const known = new Set((await db.select({ source: schema.boards.source, board: schema.boards.board }).from(schema.boards)).map(boardKey));
  const fresh = refs.filter((r) => !known.has(boardKey(r)));
  let added = 0;
  for (let i = 0; i < fresh.length; i += 500) {
    const rows = await db.insert(schema.boards).values(fresh.slice(i, i + 500).map((r) => ({ source: r.source, board: r.board, origin })))
      .onConflictDoNothing().returning({ board: schema.boards.board });
    added += rows.length;
  }
  return added;
}

/** The starting list, so a fresh install reads something on its first refresh. */
export async function seedBoards(): Promise<number> {
  return registerBoards((Object.keys(BOARDS) as Source[]).flatMap((source) => BOARDS[source].map((board) => ({ source, board }))), "seed");
}

/** Boards named by addresses the candidate used (queued, applied to, saved). */
export async function learnFromUrls(urls: string[]): Promise<number> {
  return registerBoards(boardsFromUrls(urls), "seen");
}

async function fetchText(url: string, timeout = 60_000): Promise<{ status: number; body: string }> {
  const res = await fetch(url, { headers: { "user-agent": UA }, signal: AbortSignal.timeout(timeout), cache: "no-store" });
  return { status: res.status, body: res.ok ? await res.text() : "" };
}

/** Every board in the public lists (and any in KESTREL_DISCOVERY_LISTS, comma-separated addresses). */
export async function discoverFromLists(lists = [...PUBLIC_LISTS, ...(process.env.KESTREL_DISCOVERY_LISTS ?? "").split(",").map((s) => s.trim()).filter(Boolean)]): Promise<{ found: number; added: number; failed: string[] }> {
  let found = 0, added = 0;
  const failed: string[] = [];
  for (const list of lists) {
    try {
      const { status, body } = await fetchText(list, 120_000);
      if (status !== 200) { failed.push(`${list}: ${status}`); continue; }
      const refs = boardsFromUrls(urlsIn(body));
      found += refs.length;
      added += await registerBoards(refs, "list");
    } catch (e) {
      failed.push(`${list}: ${e instanceof Error ? e.message : String(e)}`);
    }
  }
  return { found, added, failed };
}

interface CrawlProgress { pages: number; next: number; done: boolean }

async function state(key: string): Promise<CrawlProgress | null> {
  const db = await getDb();
  const [row] = await db.select().from(schema.discoveryState).where(eq(schema.discoveryState.key, key)).limit(1);
  return (row?.value as unknown as CrawlProgress) ?? null;
}
async function save(key: string, value: CrawlProgress): Promise<void> {
  const db = await getDb();
  await db.insert(schema.discoveryState).values({ key, value: value as unknown as Record<string, unknown> })
    .onConflictDoUpdate({ target: schema.discoveryState.key, set: { value: value as unknown as Record<string, unknown>, updatedAt: new Date() } });
}

/** One request to the index, waiting out its rate limit (it asks callers to go slowly). */
async function indexGet(url: string): Promise<string | null> {
  for (let attempt = 0; attempt < 5; attempt++) {
    try {
      const { status, body } = await fetchText(url, 120_000);
      if (status === 200) return body;
      if (status === 404) return "";
      // 503 / 429: the index is busy. Back off and try again.
      await sleep(5_000 * 2 ** attempt);
    } catch {
      await sleep(5_000 * 2 ** attempt);
    }
  }
  return null;
}

/**
 * Walks the newest Common Crawl index for every system's hosts and registers each board it names.
 * Resumes where the last run stopped; a new monthly index starts over (new boards appear in it).
 * `maxRequests` bounds one run's work so a refresh is not held up; the rest is picked up next time.
 */
export async function discoverFromCrawl(opts: { maxRequests?: number; pause?: number } = {}): Promise<{ collection: string; requests: number; found: number; added: number; remaining: number }> {
  const pause = opts.pause ?? 1500;
  const info = await indexGet("https://index.commoncrawl.org/collinfo.json");
  if (!info) throw new Error("The Common Crawl index did not answer");
  const collection = (JSON.parse(info) as Array<{ id: string }>)[0]?.id;
  if (!collection) throw new Error("The Common Crawl index lists no collection");
  let requests = 0, found = 0, added = 0, remaining = 0;
  const budget = opts.maxRequests ?? Infinity;
  for (const p of CRAWL_PATTERNS) {
    const key = `crawl:${collection}:${p.url}:${p.filter ?? ""}`;
    let st = await state(key);
    if (st?.done) continue;
    if (!st) {
      if (requests >= budget) { remaining++; continue; }
      const count = await indexGet(crawlQuery(collection, p, "count"));
      requests++;
      await sleep(pause);
      if (count === null) { remaining++; continue; }
      const pages = count ? Number((JSON.parse(count) as { pages?: number }).pages ?? 0) : 0;
      st = { pages, next: 0, done: pages === 0 };
      await save(key, st);
    }
    while (!st.done) {
      if (requests >= budget) { remaining++; break; }
      const body = await indexGet(crawlQuery(collection, p, st.next));
      requests++;
      await sleep(pause);
      if (body === null) { remaining++; break; }
      const refs = boardsFromUrls(crawlUrls(body)).filter((r) => r.source === p.source);
      found += refs.length;
      added += await registerBoards(refs, "crawl");
      st = { ...st, next: st.next + 1, done: st.next + 1 >= st.pages };
      await save(key, st);
    }
  }
  return { collection, requests, found, added, remaining };
}

// ---- running it in the background ---------------------------------------------------------------

export interface DiscoveryStatus { running: boolean; startedAt?: number; finishedAt?: number; note: string }
const g = globalThis as unknown as { __kestrelDiscovery?: DiscoveryStatus };
const status = (): DiscoveryStatus => (g.__kestrelDiscovery ??= { running: false, note: "" });
export const discoveryStatus = (): DiscoveryStatus => ({ ...status() });

/** Starts discovery unless it is already running. Resolves when it finishes. */
export async function discover(opts: { crawl?: boolean; lists?: boolean; maxRequests?: number } = {}): Promise<DiscoveryStatus> {
  const s = status();
  if (s.running) return discoveryStatus();
  Object.assign(s, { running: true, startedAt: Date.now(), note: "Looking for employers on each platform…" });
  const notes: string[] = [];
  try {
    await seedBoards();
    if (opts.lists !== false) {
      const l = await discoverFromLists();
      notes.push(`public lists: ${l.added} new of ${l.found}${l.failed.length ? ` (${l.failed.length} unreachable)` : ""}`);
    }
    if (opts.crawl !== false) {
      try {
        const c = await discoverFromCrawl({ maxRequests: opts.maxRequests });
        notes.push(`Common Crawl ${c.collection}: ${c.added} new of ${c.found}${c.remaining ? `, ${c.remaining} pattern(s) to finish next time` : ", all platforms done"}`);
      } catch (e) {
        notes.push(`Common Crawl: ${e instanceof Error ? e.message : String(e)}`);
      }
    }
  } finally {
    Object.assign(s, { running: false, finishedAt: Date.now(), note: notes.join("; ") });
    await getDb().then((db) => db.insert(schema.discoveryState).values({ key: "last-run", value: { at: Date.now(), note: s.note } })
      .onConflictDoUpdate({ target: schema.discoveryState.key, set: { value: { at: Date.now(), note: s.note }, updatedAt: new Date() } })).catch(() => {});
  }
  return discoveryStatus();
}

/** When discovery last finished, across restarts. */
export async function lastDiscoveryAt(): Promise<number | null> {
  const db = await getDb();
  const [row] = await db.select().from(schema.discoveryState).where(eq(schema.discoveryState.key, "last-run")).limit(1);
  return (row?.value as { at?: number } | undefined)?.at ?? null;
}

/** How many boards Kestrel knows, by platform and state. */
export async function boardCounts(): Promise<{ total: number; live: number; bySource: Record<string, number> }> {
  const db = await getDb();
  const rows = await db.select({ source: schema.boards.source, status: schema.boards.status, n: sql<number>`count(*)::int` }).from(schema.boards).groupBy(schema.boards.source, schema.boards.status);
  const bySource: Record<string, number> = {};
  let total = 0, live = 0;
  for (const r of rows) {
    total += r.n;
    if (r.status === "ok") live += r.n;
    if (r.status !== "dead") bySource[r.source] = (bySource[r.source] ?? 0) + r.n;
  }
  return { total, live, bySource };
}

export async function boardsToRead(now = Date.now()): Promise<BoardRef[]> {
  const db = await getDb();
  const weekAgo = new Date(now - 7 * 864e5);
  // Dead boards are given another chance once a week: employers move systems and come back.
  return db.select({ source: schema.boards.source, board: schema.boards.board }).from(schema.boards)
    // Built with drizzle's own operators, not a raw template: the production driver (postgres-js) cannot send a Date as a raw parameter.
    .where(or(ne(schema.boards.status, "dead"), isNull(schema.boards.checkedAt), lt(schema.boards.checkedAt, weekAgo)));
}

export async function markBoard(r: BoardRef, outcome: { postings: number } | { error: string }): Promise<void> {
  const db = await getDb();
  const where = and(eq(schema.boards.source, r.source), eq(schema.boards.board, r.board));
  if ("error" in outcome) {
    await db.update(schema.boards).set({
      failures: sql`${schema.boards.failures} + 1`, lastError: outcome.error.slice(0, 300), checkedAt: new Date(),
      status: sql`case when ${schema.boards.failures} + 1 >= 3 then 'dead' else 'failing' end`,
    }).where(where);
  } else {
    await db.update(schema.boards).set({ postings: outcome.postings, failures: 0, lastError: "", checkedAt: new Date(), status: outcome.postings ? "ok" : "empty" }).where(where);
  }
}
