import { desc, eq } from "drizzle-orm";
import { deleteDocument, saveDocument } from "@/app/actions";
import { Empty, ago } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import { backendFor } from "@/lib/llm";
import { KIND_LABEL, cautions, guards, passages } from "@/lib/llm/knowledge";

export const metadata = { title: "Your history" };

const KINDS: Array<[keyof typeof KIND_LABEL, string]> = [["work", "Work for an employer"], ["project", "A project of my own"], ["writing", "Something I wrote"], ["other", "Notes"]];

export default async function History() {
  const user = await requireUser();
  const db = await getDb();
  const docs = await db.select().from(schema.documents).where(eq(schema.documents.userId, user.id)).orderBy(desc(schema.documents.updatedAt));
  const backend = backendFor(user.email);
  const g = backend.gateway;
  return (
    <div className="max-w-3xl">
      <h1 className="display text-4xl">Your history</h1>
      <p className={`mt-3 rounded-xl border px-3 py-2 text-sm ${backend.provider !== "mock" ? "border-[#cfe5d7] bg-moss-soft text-moss" : "border-[#eedcb2] bg-amber-soft text-amber"}`}>
        {backend.provider !== "mock"
          ? <>Drafts are written by {backend.provider === "gateway" ? `${g?.name} (${g?.models === "free" ? "the free models it lists today" : g?.models.join(", ")})` : backend.provider}. Only the few passages chosen for a question are sent to it.</>
          : <>Built-in drafts are active. They do not use your history.</>}
      </p>

      <form action={saveDocument} className="card mt-6 space-y-3 p-5">
        <p className="font-semibold">Add a document</p>
        <div className="grid gap-3 sm:grid-cols-[1fr_14rem]">
          <input className="input" name="title" aria-label="Document title" placeholder="Document title" required maxLength={120} />
          <select className="input" name="kind" aria-label="Document type" defaultValue="work">{KINDS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select>
        </div>
        <textarea className="input min-h-40 font-mono text-xs" name="text" aria-label="Document text" placeholder="Paste text or Markdown" />
        <div className="flex flex-wrap items-center gap-3">
          <input type="file" name="file" accept=".md,.markdown,.txt,.pdf,text/plain,text/markdown,application/pdf" className="text-sm" />
          <span className="text-xs text-mute">Markdown, TXT or PDF</span>
        </div>
        <details className="text-xs text-mute">
          <summary className="cursor-pointer">Exclude unverified facts from drafts</summary>
          <p className="mt-2">Mark a line <code>CAUTION:</code> or list it under “Facts to reconcile”.</p>
        </details>
        <button className="btn btn-dark btn-sm">Save document</button>
      </form>

      <div className="mt-6 space-y-3">
        {!docs.length ? <Empty title="No documents yet." /> : docs.map((d) => {
          const ps = passages(d);
          const limits = cautions(d);
          const unsettled = guards(d);
          return (
            <details key={d.id} className="card group p-5">
              <summary className="flex cursor-pointer list-none items-start justify-between gap-4">
                <div className="min-w-0"><p className="font-semibold">{d.title}</p><p className="mt-1 text-sm text-mute">{KINDS.find(([k]) => k === d.kind)?.[1]} · {d.words.toLocaleString()} words · {ps.length} passages{limits ? ` · ${limits} cautions` : ""}{unsettled.length ? ` · ${unsettled.length} facts held back` : ""}</p></div>
                <span className="chip shrink-0">{ago(d.updatedAt)}</span>
              </summary>
              {unsettled.length > 0 && (
                <div className="mt-4 rounded-xl bg-sand/60 p-4 text-sm">
                  <p className="font-semibold">Held back until you settle them</p>
                  <p className="mt-1 text-mute">To include a fact in drafts, correct it and remove it from the list.</p>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-mute">{unsettled.map((g, i) => <li key={i}>{g.topic}{g.held.length ? ` (figures: ${g.held.join(", ")})` : ""}</li>)}</ul>
                </div>
              )}
              <form action={saveDocument} className="mt-4 space-y-3">
                <input type="hidden" name="id" value={d.id} />
                <div className="grid gap-3 sm:grid-cols-[1fr_14rem]">
                  <input className="input" name="title" defaultValue={d.title} maxLength={120} />
                  <select className="input" name="kind" defaultValue={d.kind}>{KINDS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select>
                </div>
                <textarea className="input min-h-64 font-mono text-xs" name="text" defaultValue={d.text} />
                <div className="flex gap-2"><button className="btn btn-dark btn-sm">Save changes</button><button className="btn btn-ghost btn-sm" formAction={deleteDocument}>Delete</button></div>
              </form>
            </details>
          );
        })}
      </div>
    </div>
  );
}
