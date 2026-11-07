import { and, eq, lt, sql } from "drizzle-orm";
import { getDb, schema } from "../db";
import { boardsToRead, markBoard, seedBoards } from "./discovery";
import { lease, readState, release, writeState } from "../lease";
import { FETCHERS, PRACTICE_JOBS, type RawJob, type Source } from "./sources";

export interface IngestResult {
  boards: number;
  failed: Array<{ board: string; error: string }>;
  kept: number;
  retired: number;
  ms: number;
}

async function upsert(rows: RawJob[], seenAt: Date): Promise<void> {
  if (!rows.length) return;
  const db = await getDb();
  for (let i = 0; i < rows.length; i += 100) {
    await db
      .insert(schema.jobs)
      .values(rows.slice(i, i + 100).map((r) => ({ ...r, firstSeenAt: seenAt, lastSeenAt: seenAt, active: true })))
      .onConflictDoUpdate({
        target: schema.jobs.id,
        set: {
          title: sql`excluded.title`, family: sql`excluded.family`, level: sql`excluded.level`, location: sql`excluded.location`, remote: sql`excluded.remote`,
          department: sql`excluded.department`, url: sql`excluded.url`, applyUrl: sql`excluded.apply_url`, description: sql`excluded.description`,
          compensation: sql`excluded.compensation`, lastSeenAt: seenAt, active: true,
        },
      });
  }
}

/** Where a refresh is, for the page that started it. */
export interface IngestProgress { running: boolean; done: number; total: number; startedAt?: number; finishedAt?: number; last?: IngestResult }
const g = globalThis as unknown as { __kestrelIngest?: { running: Promise<IngestResult> | null; progress: IngestProgress } };
const st = (g.__kestrelIngest ??= { running: null, progress: { running: false, done: 0, total: 0 } });
export const ingestProgress = (): IngestProgress => ({ ...st.progress });

/** Where a refresh is, whichever server runs it: this one's own, or the latest a server wrote down. */
export async function ingestProgressAnywhere(): Promise<IngestProgress> {
  if (st.progress.running) return ingestProgress();
  const saved = await readState<IngestProgress>("ingest-progress").catch(() => null);
  if (!saved) return ingestProgress();
  // A run whose server stopped writing two minutes ago is not running any more.
  const stale = saved.value.running && Date.now() - saved.at.getTime() > 120_000;
  const mine = ingestProgress();
  const theirs = stale ? { ...saved.value, running: false } : saved.value;
  return (theirs.finishedAt ?? theirs.startedAt ?? 0) >= (mine.finishedAt ?? mine.startedAt ?? 0) ? theirs : mine;
}

/**
 * Pulls every board Kestrel knows (see discovery.ts), files each posting under a role family, and
 * retires anything a board no longer lists — which is how "verified live today" stays true. One
 * refresh at a time; a second caller gets the one already running.
 */
export function ingest(): Promise<IngestResult> {
  return (st.running ??= (async () => {
    // One refresh across all servers at a time; the lease is renewed as it goes.
    if (!(await lease("ingest", 5 * 60_000))) return { boards: 0, failed: [], kept: 0, retired: 0, ms: 0 };
    const keep = setInterval(() => {
      void lease("ingest", 5 * 60_000).catch(() => {});
      void writeState("ingest-progress", st.progress).catch(() => {});
    }, 3000);
    try { return await run(); }
    finally {
      clearInterval(keep);
      await writeState("ingest-progress", st.progress).catch(() => {});
      await release("ingest").catch(() => {});
    }
  })().finally(() => { st.running = null; }));
}

/** Starts a refresh and returns at once: a refresh over thousands of boards takes a while. */
export function startIngest(): IngestProgress {
  void ingest().catch(() => {});
  return ingestProgress();
}

async function run(): Promise<IngestResult> {
  const t0 = Date.now();
  const seenAt = new Date();
  const db = await getDb();
  await seedBoards();
  const tasks = await boardsToRead();
  const failed: IngestResult["failed"] = [];
  let kept = 0;
  let retired = 0;
  st.progress = { running: true, done: 0, total: tasks.length, startedAt: t0, last: st.progress.last };

  await upsert(PRACTICE_JOBS, seenAt);
  kept += PRACTICE_JOBS.length;

  let cursor = 0;
  const worker = async () => {
    for (;;) {
      const task = tasks[cursor++];
      if (!task) return;
      try {
        const rows = await FETCHERS[task.source as Source](task.board);
        await upsert(rows, seenAt);
        kept += rows.length;
        // Postings that were on this board before and are not any more have been taken down.
        const gone = await db
          .update(schema.jobs)
          .set({ active: false })
          .where(and(eq(schema.jobs.source, task.source), eq(schema.jobs.board, task.board), eq(schema.jobs.active, true), lt(schema.jobs.lastSeenAt, seenAt)))
          .returning({ id: schema.jobs.id });
        retired += gone.length;
        await markBoard(task, { postings: rows.length });
      } catch (e) {
        // A board that fails to load keeps its existing rows: absence of evidence is not a takedown.
        const error = e instanceof Error ? e.message : String(e);
        failed.push({ board: `${task.source}:${task.board}`, error });
        await markBoard(task, { error }).catch(() => {});
      } finally {
        st.progress.done++;
      }
    }
  };
  // Thousands of boards, most of them a single quick request. KESTREL_INGEST_CONCURRENCY sets how many at once.
  const n = Math.max(1, Number(process.env.KESTREL_INGEST_CONCURRENCY) || 24);
  await Promise.all(Array.from({ length: n }, worker));
  const result = { boards: tasks.length, failed, kept, retired, ms: Date.now() - t0 };
  st.progress = { running: false, done: tasks.length, total: tasks.length, startedAt: t0, finishedAt: Date.now(), last: result };
  return result;
}

export async function lastIngestAt(): Promise<Date | null> {
  const db = await getDb();
  const [row] = await db.select({ at: sql<Date | null>`max(${schema.jobs.lastSeenAt})` }).from(schema.jobs).where(sql`${schema.jobs.source} <> 'practice'`);
  return row?.at ? new Date(row.at) : null;
}
