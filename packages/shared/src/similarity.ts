/**
 * Answer memory: questions are matched by meaning-ish similarity rather than
 * exact text, so "Why do you want to work at Stripe?" reuses the answer you
 * wrote for "Why are you interested in working at Ramp?".
 *
 * Deliberately lexical (no embeddings): it runs inside the extension, is
 * deterministic, and is cheap enough to evaluate on every field.
 */

const STOP = new Set(
  "a an the of to in for on at by with and or is are was were be been do does did you your yours we our us this that it as from have has had will would can could should please if any what which who how why when where tell describe explain briefly about me i my".split(" "),
);

const SYNONYMS: Record<string, string> = {
  interested: "want", interest: "want", excited: "want", excites: "want", apply: "want", applying: "want", join: "want", joining: "want",
  working: "work", works: "work", role: "job", position: "job", opportunity: "job",
  organization: "company", organisation: "company", employer: "company", team: "company",
  salary: "pay", compensation: "pay", remuneration: "pay",
  expectations: "expect", expectation: "expect", expected: "expect", desired: "expect",
  hear: "heard", learn: "heard", find: "heard", found: "heard",
  relocating: "relocate", relocation: "relocate",
  experiences: "experience", years: "year", projects: "project", skills: "skill",
};

/** Lowercase, drop punctuation, replace the employer's name with a placeholder. */
export function normalizeQuestion(q: string, company?: string): string {
  let s = " " + q.toLowerCase().replace(/[’‘]/g, "'") + " ";
  if (company && company.trim().length > 1) {
    const c = company.toLowerCase().replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
    s = s.replace(new RegExp(`\\b${c}('s)?\\b`, "g"), " {company} ");
  }
  return s
    .replace(/\(.*?(required|optional).*?\)/g, " ")
    .replace(/[^a-z0-9{}+#' ]+/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

function tokens(n: string): string[] {
  return n
    .split(" ")
    .map((t) => t.replace(/'s$/, "").replace(/[{}]/g, ""))
    .filter((t) => t && !STOP.has(t))
    .map((t) => SYNONYMS[t] ?? t);
}

function trigrams(s: string): Set<string> {
  const out = new Set<string>();
  const p = `  ${s} `;
  for (let i = 0; i < p.length - 2; i++) out.add(p.slice(i, i + 3));
  return out;
}

/** 0..1 similarity between two already-normalized questions. */
export function questionSimilarity(a: string, b: string): number {
  if (!a || !b) return 0;
  if (a === b) return 1;
  const ta = new Set(tokens(a));
  const tb = new Set(tokens(b));
  if (!ta.size || !tb.size) return 0;
  let inter = 0;
  for (const t of ta) if (tb.has(t)) inter++;
  const jaccard = inter / (ta.size + tb.size - inter);
  const ga = trigrams(a);
  const gb = trigrams(b);
  let gi = 0;
  for (const g of ga) if (gb.has(g)) gi++;
  const dice = (2 * gi) / (ga.size + gb.size);
  return 0.65 * jaccard + 0.35 * dice;
}

export interface MemoryHit<T> {
  item: T;
  score: number;
}

/** Thresholds: at or above AUTO we fill silently; between SUGGEST and AUTO we only suggest. */
export const MEMORY_AUTO = 0.84;
export const MEMORY_SUGGEST = 0.55;

export const sameCompany = (a?: string, b?: string) => {
  const n = (s?: string) => (s || "").toLowerCase().replace(/\b(inc|llc|ltd|corp|corporation|co|company|technologies|labs)\b\.?/g, "").replace(/[^a-z0-9]+/g, "");
  return !!n(a) && n(a) === n(b);
};

export function bestMemoryMatch<T extends { normalized: string; company?: string }>(
  question: string,
  company: string | undefined,
  memory: T[],
): (MemoryHit<T> & { forThisCompany: boolean }) | null {
  const n = normalizeQuestion(question, company);
  let best: (MemoryHit<T> & { forThisCompany: boolean }) | null = null;
  for (const item of memory) {
    const score = questionSimilarity(n, item.normalized);
    const mine = sameCompany(item.company, company);
    // An answer written for this employer beats an equally good one written for another.
    if (!best || score > best.score || (score === best.score && mine && !best.forThisCompany)) best = { item, score, forThisCompany: mine };
  }
  return best && best.score >= MEMORY_SUGGEST ? best : null;
}
