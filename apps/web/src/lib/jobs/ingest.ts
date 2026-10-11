import { and, eq, lt, sql } from "drizzle-orm";
import { getDb, schema } from "../db";
import { BOARDS, FETCHERS, PRACTICE_JOBS, type RawJob, type Source } from "./sources";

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

let running: Promise<IngestResult> | null = null;

/**
 * Pulls every board, files each posting under a role family, and retires anything a board
 * no longer lists — which is how "verified live today" stays true.
 */
export function ingest(): Promise<IngestResult> {
  return (running ??= run().finally(() => { running = null; }));
}

async function run(): Promise<IngestResult> {
  const t0 = Date.now();
  const seenAt = new Date();
  const db = await getDb();
  const tasks = (Object.keys(BOARDS) as Source[]).flatMap((source) => BOARDS[source].map((board) => ({ source, board })));
  const failed: IngestResult["failed"] = [];
  let kept = 0;
  let retired = 0;

  await upsert(PRACTICE_JOBS, seenAt);
  kept += PRACTICE_JOBS.length;

  let cursor = 0;
  const worker = async () => {
    for (;;) {
      const task = tasks[cursor++];
      if (!task) return;
      try {
        const rows = await FETCHERS[task.source](task.board);
        await upsert(rows, seenAt);
        kept += rows.length;
        // Postings that were on this board before and are not any more have been taken down.
        const gone = await db
          .update(schema.jobs)
          .set({ active: false })
          .where(and(eq(schema.jobs.source, task.source), eq(schema.jobs.board, task.board), eq(schema.jobs.active, true), lt(schema.jobs.lastSeenAt, seenAt)))
          .returning({ id: schema.jobs.id });
        retired += gone.length;
      } catch (e) {
        // A board that fails to load keeps its existing rows: absence of evidence is not a takedown.
        failed.push({ board: `${task.source}:${task.board}`, error: e instanceof Error ? e.message : String(e) });
      }
    }
  };
  // Hundreds of boards, most of them a single quick request: twelve at a time keeps a refresh to a few minutes.
  await Promise.all(Array.from({ length: 12 }, worker));
  return { boards: tasks.length, failed, kept, retired, ms: Date.now() - t0 };
}

export async function lastIngestAt(): Promise<Date | null> {
  const db = await getDb();
  const [row] = await db.select({ at: sql<Date | null>`max(${schema.jobs.lastSeenAt})` }).from(schema.jobs).where(sql`${schema.jobs.source} <> 'practice'`);
  return row?.at ? new Date(row.at) : null;
}
