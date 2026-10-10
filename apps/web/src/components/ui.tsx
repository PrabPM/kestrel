import Link from "next/link";
import type { FitBand } from "@/lib/jobs/match";

export function Logo({ href = "/", light = false }: { href?: string; light?: boolean }) {
  return (
    <Link href={href} className={`inline-flex items-center gap-2 font-display text-xl font-semibold tracking-tight ${light ? "text-white" : "text-ink"}`}>
      <span aria-hidden className="inline-block size-3 rotate-45 rounded-[3px] bg-rust" />
      Kestrel
    </Link>
  );
}

const BAND: Record<FitBand, { label: string; cls: string }> = {
  strong: { label: "Strong fit", cls: "chip-moss" },
  good: { label: "Good fit", cls: "chip-slate" },
  stretch: { label: "Stretch", cls: "chip-amber" },
  low: { label: "Long shot", cls: "" },
};

export function FitBadge({ band, score }: { band: FitBand; score?: number }) {
  return <span className={`chip ${BAND[band].cls}`}>{BAND[band].label}{score != null ? <span className="font-normal opacity-70">· {score}</span> : null}</span>;
}

export function ago(d: Date | null | undefined): string {
  if (!d) return "";
  const days = Math.floor((Date.now() - d.getTime()) / 864e5);
  if (days <= 0) return "today";
  if (days === 1) return "yesterday";
  if (days < 30) return `${days} days ago`;
  const months = Math.floor(days / 30);
  return months === 1 ? "a month ago" : `${months} months ago`;
}

export function Empty({ title, children }: { title: string; children?: React.ReactNode }) {
  return (
    <div className="card border-dashed px-6 py-12 text-center">
      <p className="font-display text-xl">{title}</p>
      {children ? <div className="mx-auto mt-2 max-w-md text-sm text-mute">{children}</div> : null}
    </div>
  );
}
