/**
 * Learning from the candidate's own ratings. Each rated posting is reduced to a handful of features
 * (its role family, its employer, its level, remote or not, the words of its title, the skills it asks
 * for); a feature the candidate keeps liking pulls similar postings up the feed, one they keep passing
 * on pushes them down. Small and explainable on purpose: every nudge says which liked or passed-on
 * postings it comes from, and it never moves a score by more than MAX_NUDGE points.
 *
 * Signals, by weight: "More like this" +1, "Not for me" −1; applying counts +0.5, an interview or an
 * offer +1.5 (the strongest evidence of fit there is).
 */

export interface FeedbackRow { vote: number; features: string[] }
export interface Model { weights: Map<string, { weight: number; n: number }>; /** Total weight of all signals. */ signals: number }

/** No nudges until there is this much to go on. */
export const MIN_SIGNALS = 3;
export const MAX_NUDGE = 15;

const STOP = new Set(["of", "and", "the", "for", "to", "in", "a", "an", "at", "on", "with", "i", "ii", "iii", "iv", "sr", "jr", "senior", "junior", "lead", "staff", "principal", "remote", "hybrid", "us", "usa", "new", "york"]);
const titleWords = (t: string) => [...new Set(t.toLowerCase().replace(/[^a-z0-9+#]+/g, " ").split(" ").filter((w) => w.length > 1 && !STOP.has(w)))];

/** The features of a posting. `terms` are the skills it asks for (match.ts precompute). */
export function features(job: { title: string; company: string; family: string; level: number; remote: boolean }, terms: string[] = []): string[] {
  return [
    `fam:${job.family}`,
    `co:${job.company.trim().toLowerCase()}`,
    `lvl:${job.level}`,
    `remote:${job.remote ? "yes" : "no"}`,
    ...titleWords(job.title).map((w) => `t:${w}`),
    ...terms.slice(0, 15).map((k) => `k:${k.toLowerCase()}`),
  ];
}

/**
 * Each feature's lean, between −1 and 1: (liked − passed) / (liked + passed + 2). The +2 keeps one
 * rating from counting as certainty.
 */
export function learn(rows: FeedbackRow[]): Model {
  const tally = new Map<string, { pos: number; neg: number }>();
  for (const r of rows) {
    for (const f of new Set(r.features)) {
      const t = tally.get(f) ?? { pos: 0, neg: 0 };
      if (r.vote > 0) t.pos += r.vote; else t.neg -= r.vote;
      tally.set(f, t);
    }
  }
  const weights: Model["weights"] = new Map();
  for (const [f, t] of tally) weights.set(f, { weight: (t.pos - t.neg) / (t.pos + t.neg + 2), n: t.pos + t.neg });
  return { weights, signals: rows.reduce((s, r) => s + Math.abs(r.vote), 0) };
}

/** Points per kind of feature, at full lean: the employer and the kind of role say the most. */
const KIND_POINTS: Record<string, number> = { co: 8, fam: 6, t: 6, k: 4, lvl: 3, remote: 2 };
const KIND_WORD: Record<string, string> = { co: "employer", fam: "kind of role", t: "title", k: "skills", lvl: "level", remote: "remote" };

/**
 * How far this posting moves, and why. Within each kind of feature the leans are averaged (a title is
 * not liked twice for having two liked words), then weighted by kind and capped.
 */
export function nudge(model: Model, feats: string[]): { delta: number; reasons: string[] } {
  if (model.signals < MIN_SIGNALS) return { delta: 0, reasons: [] };
  const byKind = new Map<string, Array<{ f: string; w: number }>>();
  for (const f of feats) {
    const m = model.weights.get(f);
    if (!m) continue;
    const kind = f.slice(0, f.indexOf(":"));
    byKind.set(kind, [...(byKind.get(kind) ?? []), { f, w: m.weight }]);
  }
  let delta = 0;
  const parts: Array<{ points: number; text: string }> = [];
  for (const [kind, hits] of byKind) {
    const mean = hits.reduce((s, h) => s + h.w, 0) / hits.length;
    const points = mean * (KIND_POINTS[kind] ?? 2);
    if (Math.abs(points) < 0.5) continue;
    delta += points;
    const strongest = [...hits].sort((a, b) => Math.abs(b.w) - Math.abs(a.w)).slice(0, 2).map((h) => h.f.slice(h.f.indexOf(":") + 1));
    parts.push({ points, text: `${KIND_WORD[kind] ?? kind} (${strongest.join(", ")})` });
  }
  delta = Math.max(-MAX_NUDGE, Math.min(MAX_NUDGE, Math.round(delta)));
  if (!delta) return { delta: 0, reasons: [] };
  const up = parts.filter((p) => p.points > 0).sort((a, b) => b.points - a.points).map((p) => p.text);
  const down = parts.filter((p) => p.points < 0).sort((a, b) => a.points - b.points).map((p) => p.text);
  const reasons = [
    ...(up.length ? [`Like postings you rated up: ${up.slice(0, 2).join("; ")}`] : []),
    ...(down.length ? [`Like postings you passed on: ${down.slice(0, 2).join("; ")}`] : []),
  ];
  return { delta, reasons };
}
