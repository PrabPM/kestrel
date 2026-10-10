import Link from "next/link";
import { desc, eq } from "drizzle-orm";
import { APPLICATION_STATUSES } from "@kestrel/shared";
import { deleteApplication, setApplicationStatus } from "@/app/actions";
import { AutoSelect } from "@/components/client";
import { Empty, ago } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";

export const metadata = { title: "Tracker" };
const LABEL: Record<string, string> = { saved: "Saved", applied: "Applied", interviewing: "Interviewing", offer: "Offer", rejected: "Closed" };

export default async function Tracker() {
  const user = await requireUser();
  const db = await getDb();
  const apps = await db.select().from(schema.applications).where(eq(schema.applications.userId, user.id)).orderBy(desc(schema.applications.updatedAt));
  const sent = apps.filter((a) => a.status !== "saved");
  const responses = apps.filter((a) => a.status === "interviewing" || a.status === "offer").length;
  const week = sent.filter((a) => (a.appliedAt?.getTime() ?? 0) > Date.now() - 7 * 864e5).length;

  return (
    <div>
      <h1 className="display text-4xl">Tracker</h1>
      <p className="mt-2 text-sm text-mute">Every application the extension or Autopilot touches lands here on its own.</p>
      <div className="mt-6 grid gap-3 sm:grid-cols-4">
        {[["Applied", sent.length], ["This week", week], ["Interviews or offers", responses], ["Response rate", sent.length ? `${Math.round((responses / sent.length) * 100)}%` : "—"]].map(([l, v]) => (
          <div key={l} className="card p-4"><p className="font-display text-3xl">{v}</p><p className="text-xs font-medium text-mute">{l}</p></div>
        ))}
      </div>
      {!apps.length ? <div className="mt-6"><Empty title="No applications yet.">Open a role from <Link className="underline" href="/app/jobs">your feed</Link> and let the extension fill it — it will appear here when you submit.</Empty></div> : (
        <div className="mt-6 grid gap-4 lg:grid-cols-5">
          {APPLICATION_STATUSES.map((status) => {
            const col = apps.filter((a) => a.status === status);
            return (
              <section key={status} className="rounded-2xl bg-sand p-3">
                <h2 className="flex items-center justify-between px-1 text-xs font-bold uppercase tracking-wider text-mute">{LABEL[status]}<span>{col.length}</span></h2>
                <ul className="mt-3 space-y-2">
                  {col.map((a) => (
                    <li key={a.id} className="card p-3" data-app={a.title}>
                      <a href={a.url} target="_blank" rel="noreferrer" className="text-sm font-semibold leading-snug hover:underline">{a.title}</a>
                      <p className="text-xs text-mute">{a.company || "Unknown company"}</p>
                      <p className="mt-1 text-[0.7rem] text-mute">{a.appliedAt ? `Applied ${ago(a.appliedAt)}` : `Saved ${ago(a.createdAt)}`}{a.via === "autopilot" ? " · Autopilot" : ""}{a.stats ? ` · ${a.stats.filled + a.stats.kept}/${a.stats.total} fields` : ""}</p>
                      <div className="mt-2 flex items-center justify-between gap-2">
                        <form action={setApplicationStatus}><input type="hidden" name="id" value={a.id} /><AutoSelect name="status" value={a.status} options={APPLICATION_STATUSES.map((s) => [s, LABEL[s]])} /></form>
                        <form action={deleteApplication}><input type="hidden" name="id" value={a.id} /><button className="text-xs text-mute hover:text-rust" aria-label={`Remove ${a.title}`}>Remove</button></form>
                      </div>
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      )}
    </div>
  );
}
