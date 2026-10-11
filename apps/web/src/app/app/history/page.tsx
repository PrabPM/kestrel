import { desc, eq } from "drizzle-orm";
import { deleteDocument, saveDocument } from "@/app/actions";
import { Empty, ago } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import { backendFor, isOwner } from "@/lib/llm";
import { KIND_LABEL, cautions, guards, passages } from "@/lib/llm/knowledge";

export const metadata = { title: "Your history" };

const KINDS: Array<[keyof typeof KIND_LABEL, string]> = [["work", "Work for an employer"], ["project", "A project of my own"], ["writing", "Something I wrote"], ["other", "Notes"]];

export default async function History() {
  const user = await requireUser();
  const db = await getDb();
  const docs = await db.select().from(schema.documents).where(eq(schema.documents.userId, user.id)).orderBy(desc(schema.documents.updatedAt));
  // The server's own model key answers for the owner's account only; everyone else is told how to keep their own cost down.
  const backend = backendFor(user.email);
  const g = backend.gateway;
  const owner = isOwner(user.email);
  return (
    <div className="max-w-3xl">
      <h1 className="display text-4xl">Your history</h1>
      <p className="mt-2 text-mute">What you have done, in your own words: a story bank, project write-ups, a performance review, notes on a launch. When a form asks “tell us about a time…”, Kestrel finds the passages that answer it and drafts from those, so the answer is your work and your numbers. A resume alone is too thin for that.</p>
      {/* A sentence, not a badge: it wraps. */}
      <p className={`mt-3 rounded-xl border px-3 py-2 text-sm ${backend.provider !== "mock" ? "border-[#cfe5d7] bg-moss-soft text-moss" : "border-[#eedcb2] bg-amber-soft text-amber"}`}>
        {backend.provider !== "mock"
          ? <>Drafts are written by {backend.provider === "gateway" ? `${g?.name} (${g?.models === "free" ? "the free models it lists today" : g?.models.join(", ")})` : backend.provider}. Only the few passages chosen for a question are sent to it.</>
          : owner
            ? <>No model is connected, so drafts come from the built-in templates and this history is not used yet. Put your OpenRouter key (free) in apps/web/.env.local.</>
            : <>Drafts for your account come from the built-in templates, which do not read this history yet.</>}
      </p>

      {backend.provider === "mock" && !owner && (
        <p className="mt-3 text-sm text-mute">Connecting a model key of your own is planned. It need not cost much: a gateway such as OpenRouter lists models that are free to use, the search over your history runs here and costs nothing, and only the few passages a question needs are sent, so one form is one small request.</p>
      )}

      <form action={saveDocument} className="card mt-6 space-y-3 p-5">
        <p className="font-semibold">Add a document</p>
        <div className="grid gap-3 sm:grid-cols-[1fr_14rem]">
          <input className="input" name="title" placeholder="A name for it: “Paytm story bank”" required maxLength={120} />
          <select className="input" name="kind" defaultValue="work">{KINDS.map(([v, label]) => <option key={v} value={v}>{label}</option>)}</select>
        </div>
        <textarea className="input min-h-40 font-mono text-xs" name="text" placeholder="Paste it here (plain text or Markdown; headings help)…" />
        <div className="flex flex-wrap items-center gap-3">
          <input type="file" name="file" accept=".md,.markdown,.txt,.pdf,text/plain,text/markdown,application/pdf" className="text-sm" />
          <span className="text-xs text-mute">…or choose a .md, .txt or .pdf file.</span>
        </div>
        <p className="text-xs text-mute">Put a line starting with <code className="rounded bg-sand px-1">CAUTION:</code> under anything you are not sure of (“CAUTION: launch date not confirmed”), or list such facts under a heading “Facts to reconcile”. Kestrel keeps them out of every draft.</p>
        <button className="btn btn-dark btn-sm">Save document</button>
      </form>

      <div className="mt-6 space-y-3">
        {!docs.length ? <Empty title="Nothing here yet.">Start with the document you would re-read the night before an interview.</Empty> : docs.map((d) => {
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
                  <p className="mt-1 text-mute">This document lists these as unsettled, so no draft states them. To release one, correct the text below and remove its row from the list.</p>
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
