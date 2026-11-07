import { discover, discoveryStatus, lastDiscoveryAt } from "./jobs/discovery";
import { ingestProgress, lastIngestAt, startIngest } from "./jobs/ingest";
import { rateEveryone } from "./queries";
import { sweepInbound } from "./outcomes";
import { lease } from "./lease";

/**
 * Keeps the feed current without anyone pressing a button, while the app runs:
 *   - every board is re-read when the last read is older than KESTREL_REFRESH_HOURS (default 6);
 *   - once a day it looks for more employers on every platform (public lists first, then the Common
 *     Crawl index), and reads what it found;
 *   - a model rates the best-placed new postings for each account that has one (jobs/rate.ts).
 * KESTREL_SCHEDULER=off turns it off (tests, or a deployment that uses an outside scheduler and
 * POST /api/jobs/refresh with CRON_SECRET instead).
 */
const g = globalThis as unknown as { __kestrelScheduler?: boolean };
const HOUR = 3600_000;

export async function tick(now = Date.now()): Promise<"discovering" | "refreshing" | "idle"> {
  if (ingestProgress().running || discoveryStatus().running) return "idle";
  const lastFind = await lastDiscoveryAt();
  if (!lastFind || now - lastFind > 24 * HOUR) {
    // The lists are quick: read them, refresh with what they added, then walk the crawl index and refresh again.
    void discover({ crawl: false })
      .then(() => { startIngest(); return discover({ lists: false }); })
      .then(() => startIngest())
      .catch((e) => console.error("[kestrel] discovery failed", e));
    return "discovering";
  }
  const last = await lastIngestAt();
  const every = (Number(process.env.KESTREL_REFRESH_HOURS) || 6) * HOUR;
  if (!last || now - last.getTime() > every) { startIngest(); return "refreshing"; }
  return "idle";
}

export function startScheduler(): void {
  if (g.__kestrelScheduler || process.env.KESTREL_SCHEDULER === "off") return;
  g.__kestrelScheduler = true;
  // Rating runs beside the refresh: it reads what is already in the feed, within each account's daily allowance.
  // With several servers, the one holding the lease does the round; the others skip it.
  const run = () => void lease("scheduler", 14 * 60_000).then((mine) => {
    if (!mine) return;
    void tick().catch((e) => console.error("[kestrel] scheduler", e));
    void rateEveryone().catch((e) => console.error("[kestrel] AI rating", e));
    void sweepInbound().catch(() => {});
  }).catch((e) => console.error("[kestrel] scheduler lease", e));
  setTimeout(run, 30_000);
  setInterval(run, 15 * 60_000);
}
