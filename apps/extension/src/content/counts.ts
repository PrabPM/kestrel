import type { FillReport } from "../engine";

/**
 * The panel's four numbers. A required question left empty or only suggested blocks Submit, so it is the candidate's
 * now: counted under "need you", not "to review". Before, Outset, Tailscale and GuidePoint showed "0 need you" with
 * required answers missing (UAT 30 Oct 2026, Ishwarya).
 */
export function panelCounts(report: Pick<FillReport, "stats" | "items">): { filled: number; needYou: number; review: number; failed: number } {
  const st = report.stats;
  const blocking = report.items.filter((i) => i.required && (i.status === "unanswered" || i.status === "suggested")).length;
  return {
    filled: st.filled + st.kept,
    needYou: st.needsYou + blocking,
    review: Math.max(0, st.suggested + st.unanswered - blocking),
    failed: st.failed,
  };
}
