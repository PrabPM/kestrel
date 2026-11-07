import { ThumbsDown, ThumbsUp } from "lucide-react";
import { rateJob } from "@/app/actions";

/** "More like this" / "Not for me": what the feed learns the candidate's taste from (lib/jobs/feedback.ts). */
export function RateJob({ jobId, vote }: { jobId: string; vote: number }) {
  const button = (how: "up" | "down", label: string, Icon: typeof ThumbsUp, on: boolean) => (
    <form action={rateJob}>
      <input type="hidden" name="jobId" value={jobId} />
      <input type="hidden" name="vote" value={on ? "clear" : how} />
      <button className={`btn btn-ghost btn-sm ${on ? "!bg-sand !text-ink" : ""}`} title={on ? "Take this rating back" : label} aria-pressed={on} data-testid={`rate-${how}`}>
        <Icon className="size-3.5" /> {label}
      </button>
    </form>
  );
  return (
    <div className="flex items-center gap-1">
      {button("up", "More like this", ThumbsUp, vote > 0)}
      {button("down", "Not for me", ThumbsDown, vote < 0)}
    </div>
  );
}
