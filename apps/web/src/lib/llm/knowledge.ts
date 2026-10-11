/**
 * The candidate's own record, searched: the stories, project write-ups and notes they have added
 * (Your history), cut into passages and ranked against each question, so that a draft is written from
 * what they actually did rather than from a two-line profile.
 *
 * Ranking is by the words a question and a passage share (BM25). That needs no model, costs nothing,
 * runs here, and sends nothing anywhere. What goes to a model is only the handful of passages chosen.
 *
 * A record like this also says what must NOT be claimed, and that is read as carefully as the rest:
 *   - a note in the text ("CAUTION: …", "Your fact needed: …", a warning box) binds the chapter it sits in;
 *   - a section headed "Limits", "What not to claim" or "What it is not" binds its chapter;
 *   - a section headed "Facts to reconcile", "Your facts needed" or "Check before saying" lists facts the
 *     candidate has not settled. Nothing in it is ever evidence. Each row is matched to the chapters it
 *     concerns, and the figures it disputes are held back from any answer until the row is removed.
 *
 * And it often says which story answers which question (a "Story finder", "Which project for which
 * question"). Those tables are read as signposts: a row pulls its story toward the questions it names.
 * A signpost is never evidence either, so a headline number in a finder table is never quoted from it.
 */
import { canon, sentences, specific } from "./voice";

export type DocKind = "work" | "project" | "writing" | "other";
export interface Doc { id: string; title: string; kind: DocKind; text: string }

export interface Passage {
  doc: string;
  kind: DocKind;
  /** Where in the document this is: "Story bank › 3. Pricing engine › What I did". */
  path: string;
  text: string;
  /** The chapter it belongs to (one story, one project), and whether it opens that chapter. */
  chapter: string;
  lead: boolean;
  /** Under a heading that says it is an idea or a plan ("How I would…", "Next bets"): not something done. */
  proposed: boolean;
}

/** A fact the candidate has listed as unsettled. */
export interface Guard {
  doc: string;
  topic: string;
  /** What the model is told. */
  line: string;
  /** Chapter numbers it names ("S6", "chapter 31", "7. KYB Donut"). */
  refs: number[];
  /** Figures in dispute, in canonical form: not to appear in an answer. */
  held: string[];
}

interface Chapter { key: string; doc: string; title: string; number: number | null; cautions: string[]; headed: boolean }
/** A row of a finder table: words that should lead to a chapter. Searched, never shown. */
interface Signpost { chapter: string; kind: DocKind; text: string; weight: number; phrases: string[] }
interface Cut { passages: Passage[]; chapters: Map<string, Chapter>; guards: Guard[]; signposts: Signpost[] }

/** What the model is told a passage is. A side project must never be passed off as work for an employer. */
export const KIND_LABEL: Record<DocKind, string> = {
  work: "Work experience",
  project: "Personal project (the candidate's own build, not work for an employer)",
  writing: "The candidate's own writing",
  other: "The candidate's notes",
};

const UNKNOWN = /^\s*\**\s*(unverified|not (yet )?(verified|established|confirmed)|your facts? needed|to (be )?confirm(ed)?|tbc)\b[^:]{0,24}:\**\s*/i;
const WARN = /^\s*\**\s*(caution|warning|do not (claim|quote|state|say)|how to say it)\b[^:]{0,24}:\**\s*/i;
const LIMITS_HEAD = /\b(limits?|what not to claim|what it is not|do not claim|not established|caveats?)\b/i;
const GUARD_HEAD = /\b(facts? to reconcile|your facts? needed|facts? needed|check before (saying|you say)|unsettled|open facts?)\b/i;
/** Headings over what the candidate would do, as against what they did. */
const PROPOSAL_HEAD = /\b(how i would|what i would|i would (build|do|change|deploy)|proposals?|proposed|idea \d|ideas\b|next bets|vision|first \d+ days|if i (were|had)|roadmap ideas)\b/i;
const FINDER_HEAD = /\b(finder|by question|which \w+ for which|every \w+ in one line|at a glance)\b/i;
const REF = /\bS(\d{1,3})\b|\bchapter\s+(\d{1,3})\b|\((?:#)?(\d{1,3})[)-]|^\s*(\d{1,3})\.\s/gi;
const numbersIn = (cell: string) => [...cell.matchAll(REF)].map((m) => Number(m[1] ?? m[2] ?? m[3] ?? m[4]));
/** A "what we use" cell that keeps every version ("Both kept"): two things, or one thing told two ways. Nothing is ruled out. */
const KEEPS_ALL = /^(both|each|all)\b/i;
/** One that only points elsewhere ("V1", "Not stated") gives the model nothing to say. */
const POINTER = /^(as )?(v\d+|version \d+)\b|^the \w+ part$|^not (stated|used)$|^(the )?(resume|résumé|cv|brief|book|story bank|readme|repository)$/i;

const plain = (md: string) => md
  .replace(/!\[[^\]]*\]\([^)]*\)/g, "").replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
  .replace(/^\s*>\s?/gm, "").replace(/^\s*\[!\w+\]\s*$/gm, "").replace(/^(\s*[-*] )\[[ x]\] /gim, "$1")
  .replace(/\*\*(.+?)\*\*/g, "$1").replace(/(^|\s)[*_]([^*_\n]+)[*_]/g, "$1$2").replace(/`([^`]+)`/g, "$1")
  .replace(/^\s*\|?[\s:|-]{5,}\|?\s*$/gm, "").replace(/\s*\|\s*/g, " | ").replace(/^ \| | \| $/gm, "")
  .replace(/[ \t]+/g, " ").replace(/\n{2,}/g, "\n").trim();
const words = (s: string) => s.split(/\s+/).filter(Boolean).length;
/** Contact details have no business in a prompt: no answer needs them, and the form's own fields carry them. */
const scrub = (s: string) => s
  .replace(/[\w.+-]+@[\w-]+(?:\.[\w-]+)+/g, "[email]")
  .replace(/(?:\+\d{1,3}[\s.-]?)?(?:\(\d{2,4}\)[\s.-]?)?\b\d{3}[\s.-]\d{3,4}[\s.-]\d{3,4}\b|\+\d{1,3}[\s-]?\d{4,5}[\s-]?\d{5,6}\b/g, "[phone]");

const cells = (row: string) => row.trim().replace(/^\||\|$/g, "").split("|").map((c) => plain(c));
const isTable = (block: string) => /^\s*\|.*\|\s*\n\s*\|?[\s:|-]{3,}\|/.test(block);
const bullets = (block: string) => block.split(/\n(?=\s*[-*] )/).map((b) => plain(b.replace(/^\s*[-*] /, ""))).filter(Boolean);
const refsIn = (s: string) => [...new Set([...s.matchAll(/\b(?:S|chapter\s+|ch\.\s*)(\d{1,3})\b/gi), ...s.matchAll(/^\s*(\d{1,3})\.\s/g)].map((m) => Number(m[1])))];
const heldIn = (s: string) => [...new Set(canon(s).filter(specific))];

/** Rows and bullets of an "unsettled facts" section, each as one guard. */
function guardsOf(doc: Doc, block: string, heading: string): Guard[] {
  if (isTable(block)) {
    const [head, , ...rows] = block.trim().split("\n");
    const header = cells(head);
    // "What this book uses": the last column is the wording to use. Otherwise every column is a version of the fact.
    const resolves = /\b(uses?|use|preferred|wording|say)\b/i.test(header[header.length - 1] ?? "") && header.length >= 3;
    // A list of what is missing ("Your facts needed"), rather than of what conflicts.
    const supply = !resolves && (/\b(needed|missing|supply)\b/i.test(heading) || /\b(supply|needed|missing|to add)\b/i.test(header.slice(1).join(" ")) || header.length === 2);
    return rows.map((r) => cells(r)).filter((c) => c.length >= 2 && c[0]).map((c): Guard => {
      const use = resolves ? c[c.length - 1] : "";
      // Two leading name columns ("SignalMap | Size of the sample") make one topic.
      const named = !resolves && !supply && c.length >= 4 ? 2 : 1;
      const topic = c.slice(0, named).join(", ");
      const versions = c.slice(named, resolves ? -1 : undefined).join(" ");
      if (supply) return { doc: doc.title, topic: c[0], refs: refsIn(c[0]), held: [], line: `${c[0]}: not established, do not state it. Missing: ${c.slice(1).filter(Boolean).join("; ")}` };
      const keepsAll = KEEPS_ALL.test(use.trim());
      const usable = !!use && !keepsAll && !POINTER.test(use.trim());
      // Which figures are in dispute. Where a wording is given, the versions' figures that the wording does not use, and
      // only if the versions differ in a figure at all (otherwise it is the wording that was in question, not the number).
      // Where one source was simply preferred, or no choice is recorded, every figure in the row.
      const inVersions = heldIn(versions);
      const keep = new Set([...canon(use), ...canon(topic)]);
      const held = keepsAll ? [] : usable ? (inVersions.length >= 2 ? inVersions.filter((f) => !keep.has(f)) : []) : heldIn(`${topic} ${versions}`);
      return {
        doc: doc.title, topic, refs: refsIn(c[0]), held,
        line: usable ? `${topic}: the candidate's own records disagree. Put it only this way: ${use}` : `${topic}: the candidate's own records disagree. Leave the figure, date or detail out.`,
      };
    });
  }
  if (/^\s*[-*] /.test(block)) {
    return bullets(block).map((b): Guard => {
      const topic = (/^([^.:]{3,60})[.:]/.exec(b)?.[1] ?? b.split(/\s+/).slice(0, 6).join(" ")).trim();
      return { doc: doc.title, topic, refs: refsIn(topic), held: [], line: `Check before saying. ${b}` };
    });
  }
  return [];
}

const cuts = new Map<string, Cut>();

/** Cuts a document into passages of about `size` words along its own headings, and reads out its cautions. */
export function cut(doc: Doc, size = 170): Cut {
  const cacheKey = `${doc.id}:${doc.kind}:${doc.title}:${doc.text.length}:${size}`;
  const hit = cuts.get(cacheKey);
  if (hit) return hit;
  const blocks = doc.text.replace(/\r/g, "").split(/\n{2,}/);
  const headingOf = (b: string) => (b.trim().includes("\n") ? null : /^(#{1,5})\s+(.*)$/.exec(b.trim()));
  // A chapter is one story or one project: the second level of heading the document uses (the first is its parts or its title).
  const levels = [...new Set(blocks.map((b) => headingOf(b)?.[1].length).filter((n): n is number => !!n))].sort((a, b) => a - b);
  const depth = levels[1] ?? levels[0] ?? 0;

  const out: Cut = { passages: [], chapters: new Map(), guards: [], signposts: [] };
  const routes: Array<{ text: string; to: number[]; phrases: string[] }> = [];
  const trail: string[] = [];
  let buf: string[] = [];
  const chapterNow = (): Chapter => {
    const parts = trail.slice(0, depth).filter(Boolean);
    const key = `${doc.id}#${parts.join(" › ")}`;
    let c = out.chapters.get(key);
    if (!c) {
      const title = parts[parts.length - 1] ?? doc.title;
      c = { key, doc: doc.title, title, number: /^(\d{1,3})\.\s/.test(title) ? Number(/^(\d{1,3})\./.exec(title)![1]) : null, cautions: [], headed: parts.length > 0 };
      out.chapters.set(key, c);
    }
    return c;
  };
  const seen = new Set<string>();
  const flush = () => {
    const text = scrub(plain(buf.join("\n\n")));
    buf = [];
    if (words(text) < 6) return;
    const c = chapterNow();
    out.passages.push({ doc: doc.title, kind: doc.kind, path: [doc.title, ...trail.filter(Boolean)].filter((h, i, all) => h.toLowerCase() !== all[i - 1]?.toLowerCase()).join(" › "), text, chapter: c.key, lead: !seen.has(c.key), proposed: trail.some((h) => h && PROPOSAL_HEAD.test(h)) });
    seen.add(c.key);
  };
  for (const raw of blocks) {
    const heading = headingOf(raw);
    if (heading) {
      flush();
      const level = heading[1].length;
      trail.length = level - 1;
      trail[level - 1] = plain(heading[2]).replace(/^part [ivx\d]+\s*[—–:-]\s*/i, "");
      continue;
    }
    const inGuards = trail.some((h) => h && GUARD_HEAD.test(h));
    if (inGuards) { out.guards.push(...guardsOf(doc, raw, trail.filter((h) => h && GUARD_HEAD.test(h)).join(" "))); continue; }
    if (trail.some((h) => h && FINDER_HEAD.test(h))) {
      // "Disagree and commit | S5 | None": the words lead to chapter 5. The first chapter a row names is its answer, the rest are backups.
      if (isTable(raw)) for (const row of raw.trim().split("\n").slice(2)) {
        const raws = row.trim().replace(/^\||\|$/g, "").split("|");
        const to = [...new Set(raws.flatMap((c) => numbersIn(c)))];
        const said = raws.map((c) => plain(c.replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")).replace(REF, " ")).filter((c) => /[a-z]{3}/i.test(c));
        // The first cell with words in it says what kind of question (or which story) the row is about: "Ambiguity", "Risk, compliance".
        if (to.length && said.length) routes.push({ text: said.join(". "), to, phrases: said[0].split(/[;,]|\bor\b/).map((x) => x.trim()).filter(Boolean) });
      }
      continue;
    }
    // A callout: "> [!WARNING]" and the lines under it.
    const callout = /^\s*>\s*\[!(\w+)\]/.exec(raw)?.[1]?.toUpperCase();
    const body = raw.replace(/^\s*>\s*\[!\w+\]\s*\n?/, "").replace(/^\s*>\s?/gm, "");
    if (UNKNOWN.test(body)) { chapterNow().cautions.push(`Not established, do not state it: ${plain(body.replace(UNKNOWN, ""))}`); continue; }
    if (WARN.test(body) || callout === "CAUTION" || callout === "WARNING") { chapterNow().cautions.push(plain(body.replace(/^\s*\**\s*(caution|warning)\b[^:]{0,24}:\**\s*/i, ""))); continue; }
    const inLimits = trail.slice(depth).some((h) => h && LIMITS_HEAD.test(h));
    if (inLimits && !callout) { chapterNow().cautions.push(...(/^\s*[-*] /.test(raw) ? bullets(raw) : [plain(raw)])); continue; }
    if (words(buf.join(" ")) + words(raw) > size && buf.length) flush();
    buf.push(raw);
  }
  flush();
  const byNumber = new Map([...out.chapters.values()].filter((c) => c.number !== null).map((c) => [c.number!, c.key]));
  for (const r of routes) r.to.forEach((n, i) => { const chapter = byNumber.get(n); if (chapter) out.signposts.push({ chapter, kind: doc.kind, text: r.text, weight: i === 0 ? 1 : 0.3, phrases: r.phrases }); });
  if (cuts.size > 40) cuts.clear();
  cuts.set(cacheKey, out);
  return out;
}

/** The passages of a document (what a search can return). */
export const passages = (doc: Doc, size?: number): Passage[] => cut(doc, size).passages;

const STOP = new Set("a an and are as at be been but by can could did do does for from had has have how i if in into is it its may me my of on or our so that the their them then there these they this to us was we were what when where which who why will with would you your about tell describe please share any some more most other than also just very time example give want work working worked experience role position company job like using used use briefly explain".split(" "));
const stem = (w: string) => (w.length > 5 ? w.replace(/(ations?|ments?|ings?|ied|ies|ed|es|s)$/, "") : w.replace(/s$/, ""));
export const tokens = (s: string) => (s.toLowerCase().replace(/\b(?:0|zero)[\s-]*(?:to|-)[\s-]*(?:1|one)\b/g, " zerotoone ").match(/[a-z][a-z0-9+#.-]*[a-z0-9+#]|[a-z]|\d+/g) ?? []).filter((w) => !STOP.has(w)).map(stem).filter((w) => w.length > 1);

/**
 * How application questions name the common themes, and the words a story bank files them under.
 * "What are you most proud of" and "your most impactful project" are the same question.
 */
const THEMES: Array<[RegExp, string]> = [
  [/\b(proud\w*|achievements?|accomplish\w*|biggest win|greatest success|most significant|biggest impact)\b/i, "impactful impact project"],
  [/\b(fail\w*|mistakes?|went wrong|did ?n[o']t go (well|as planned)|setbacks?|regret)\b/i, "failure failed"],
  [/\b(disagree\w*|push(ed)? ?back)\b/i, "disagree commit disagreement"],
  [/\b(conflict|difficult (colleague|co-?worker|stakeholder|person|teammate)|tension)\b/i, "conflict difficult colleague"],
  [/\b(ambigu\w+|unclear|uncertain\w*|little (guidance|direction))\b/i, "ambiguity"],
  [/\b(led|leadership|managed a team|mentor\w*|coach\w*)\b/i, "leadership team"],
  [/\b(prioriti[sz]\w+|competing (priorities|requests|demands))\b/i, "prioritization"],
  [/\b(metrics?|analy\w+|measur\w+|a\/b|experiments?)\b/i, "metrics data measurement"],
  [/\b(from scratch|new product|ground up|first version)\b/i, "zerotoone launch"],
  [/\b(ai|ml|llms?|machine learning|gen(erative)? ?ai|language models?)\b/i, "ai llm"],
  [/\b(technical(ly)?|architecture|system design)\b/i, "technical depth"],
  [/\b(discovery|(customers?|users?) (feedback|research|interviews?|insights?))\b/i, "discovery customer insight"],
  [/\b(regulat\w+|fraud|compliance)\b/i, "risk compliance"],
  [/\b(influenc\w+|without authority|cross[- ]functional)\b/i, "cross-functional alignment authority"],
  [/\b(ethic\w*|integrity|right thing)\b/i, "ethics judgment trust"],
  [/\b(revenue|monetiz\w+|pricing)\b/i, "revenue growth monetization"],
];
/** A question about what the candidate would do, not what they did. What they did is no answer to it. */
const WOULD = /\b(what|how|where|which) (\w+ )?would you\b|\bwould you (build|change|improve|do|approach|prioriti[sz]e|start)\b|\bif you (were|joined|had|could)\b|\bfirst (30|60|90|\d+|hundred|thirty|sixty|ninety) days\b/i;
/** A question about something built outside work: personal projects answer it, and the role being applied for picks which. */
const SIDE = /\b(side|personal|hobby|spare[- ]time|open[- ]source|portfolio)\b[^.?]*\b(projects?|builds?|built|apps?|tools?)\b|\b(outside|beyond) (of )?(work|your (day )?job)\b|\bon your own time\b/i;

interface Entry { chapter: string; kind: DocKind; weight: number; passage: Passage | null; early: boolean; phrases: string[][] }
interface Index { entries: Entry[]; chapters: Map<string, Chapter>; guards: Guard[]; tf: Array<Map<string, number>>; len: number[]; df: Map<string, number>; avg: number }
const indexes = new Map<string, Index>();

function index(docs: Doc[]): Index {
  const key = docs.map((d) => `${d.id}:${d.kind}:${d.title}:${d.text.length}`).join("|");
  const hit = indexes.get(key);
  if (hit) return hit;
  const parts = docs.map((d) => cut(d));
  const entries: Entry[] = [];
  const texts: string[] = [];
  for (const c of parts) {
    const before = new Map<string, number>();
    for (const p of c.passages) {
      const at = before.get(p.chapter) ?? 0;
      // The opening of a chapter is its summary: the headline, the short telling.
      // An idea is a poor answer to "what have you done": it is found only when little else is.
      entries.push({ chapter: p.chapter, kind: p.kind, weight: p.proposed ? 0.4 : 1, passage: p, early: at < 450, phrases: [] });
      // A passage is found by its headings as readily as by its text ("the pricing engine story").
      texts.push(`${p.text} ${p.path} ${p.path}`);
      before.set(p.chapter, at + words(p.text));
    }
    for (const sp of c.signposts) { entries.push({ chapter: sp.chapter, kind: sp.kind, weight: sp.weight, passage: null, early: false, phrases: sp.phrases.map((x) => tokens(x)).filter((x) => x.length) }); texts.push(sp.text); }
  }
  const tf = texts.map((t) => {
    const m = new Map<string, number>();
    for (const w of tokens(t)) m.set(w, (m.get(w) ?? 0) + 1);
    return m;
  });
  const df = new Map<string, number>();
  for (const m of tf) for (const t of m.keys()) df.set(t, (df.get(t) ?? 0) + 1);
  const len = tf.map((m) => [...m.values()].reduce((a, b) => a + b, 0));
  const built: Index = {
    entries, chapters: new Map(parts.flatMap((c) => [...c.chapters])), guards: parts.flatMap((c) => c.guards),
    tf, len, df, avg: len.reduce((a, b) => a + b, 0) / Math.max(1, len.length),
  };
  if (indexes.size > 20) indexes.clear();
  indexes.set(key, built);
  return built;
}

/** A disputed figure, and the words that tell which claim it belongs to ("60%" of chargebacks, not of fraud). */
export interface Held { figure: string; near: string[] }

export interface Found {
  passages: Passage[];
  /** For each passage, the questions (by position) it was chosen for. */
  asked: number[][];
  /** What must not be said, or how it must be said, about the chapters these passages come from. */
  boundaries: string[];
  /** Disputed figures: an answer stating one has that sentence taken out (see withhold). */
  held: Held[];
}

export interface RetrieveOptions {
  /** Words of evidence for any one question, and for the whole batch. */
  perQuery?: number;
  budget?: number;
  /** The role being applied for. It tilts the choice between two equally good stories; it never chooses alone. */
  context?: string;
  /** Words that say nothing about the candidate: the employer's own name. */
  ignore?: string;
}

interface Ranked { chapter: string; kind: DocKind; total: number; best: number; matched: number; is: number[]; score: number[] }

/** The chapters that fit one question, best first. */
function rank(ix: Index, q: string, opts: RetrieveOptions): Ranked[] {
  const drop = new Set(tokens(opts.ignore ?? ""));
  const qt = new Set(tokens(q).filter((t) => !drop.has(t)));
  const themes = new Set(THEMES.filter(([re]) => re.test(q)).flatMap(([, add]) => tokens(add)).filter((t) => !qt.has(t)));
  const ctx = new Set(tokens(opts.context ?? "").filter((t) => !qt.has(t) && !drop.has(t)));
  const side = SIDE.test(q);
  const would = WOULD.test(q);
  if (!qt.size && !themes.size) return [];
  const N = ix.entries.length;
  const hits = ix.entries.map(() => 0);
  const score = ix.entries.map((e, i) => {
    let s = 0;
    const add = (t: string, weight: number, counts: boolean) => {
      const f = ix.tf[i].get(t);
      if (!f) return;
      const n = ix.df.get(t) ?? 0;
      s += weight * Math.log(1 + (N - n + 0.5) / (n + 0.5)) * (f * 2.4) / (f + 1.4 * (0.25 + 0.75 * ix.len[i] / ix.avg));
      if (counts) hits[i]++;
    };
    for (const t of qt) add(t, e.passage ? 1 : 0.5, true);
    for (const t of themes) add(t, e.passage ? 0.8 : 0.4, true);
    // Asked for a side project, the role decides which one; otherwise it only breaks ties.
    if (s > 0 || (side && e.kind === "project")) for (const t of ctx) add(t, side ? 0.6 : 0.15, false);
    // Employers ask about experience: work for an employer leads, and a personal project supports it unless asked for.
    const kind = side ? (e.kind === "project" ? 1.4 : e.kind === "work" ? 0.35 : 0.8) : e.kind === "work" ? 1 : e.kind === "project" ? 0.7 : 0.85;
    // "What would you build first?" is answered from what they have said they would do, or from nothing here.
    if (would && e.passage) return e.passage.proposed ? s * kind : 0;
    return s * e.weight * kind;
  });
  // The candidate's own finder names this kind of question outright ("Ambiguity", "Disagree and commit"). That is
  // their choice of story, and it outweighs any count of shared words: more than twice the best passage for the
  // story the row leads with (so no chapter gets in beside it on shared words alone), a nudge for its backups.
  const top = Math.max(6, ...score);
  ix.entries.forEach((e, i) => {
    const named = e.phrases.filter((ph) => ph.every((t) => qt.has(t) || themes.has(t)));
    if (!named.length || would) return;
    const size = Math.max(...named.map((ph) => ph.length));
    hits[i] = Math.max(2, size);
    score[i] = top * (2.2 + 0.1 * Math.min(3, size)) * e.weight * (side ? (e.kind === "project" ? 1.4 : 0.35) : e.kind === "project" ? 0.7 : 1);
  });
  const by = new Map<string, number[]>();
  score.forEach((s, i) => { if (s > 0) by.set(ix.entries[i].chapter, [...(by.get(ix.entries[i].chapter) ?? []), i]); });
  const wanted = qt.size + (themes.size ? 1 : 0);
  return [...by.entries()].map(([chapter, is]): Ranked => {
    const top = [...is].sort((a, b) => score[b] - score[a]);
    return { chapter, kind: ix.entries[is[0]].kind, is, score, best: score[top[0]], matched: Math.max(...is.map((i) => hits[i])), total: score[top[0]] + 0.5 * (score[top[1]] ?? 0) + 0.25 * (score[top[2]] ?? 0) };
  })
    // One shared word is a coincidence unless it is the only word the question has, or a rare one.
    .filter((c) => c.best > 1.2 && (c.matched >= 2 || wanted <= 1 || c.best >= 4.2 || side))
    .sort((a, b) => b.total - a.total);
}

/**
 * What a batch of questions is answered from. Each question picks the chapter (the story, the project)
 * that fits it best, then the passages of that chapter: its opening first, then the ones that fit the
 * question best. An answer drawn from one story holds together, and one stitched from three does not.
 * A question that nothing in the record speaks to gets nothing, rather than the least bad passage.
 */
export function retrieve(docs: Doc[], queries: string[], opts: RetrieveOptions = {}): Found {
  const none: Found = { passages: [], asked: [], boundaries: [], held: [] };
  if (!docs.length || !queries.length) return none;
  const ix = index(docs);
  const budget = opts.budget ?? 1900;
  // Every question gets its share: a form with ten questions does not spend it all on the first four.
  const perQuery = Math.max(180, Math.min(opts.perQuery ?? 480, Math.floor(budget / queries.length)));
  const order: number[] = [];
  const asked = new Map<number, number[]>();
  for (const [qi, q] of queries.entries()) {
    const all = rank(ix, q, opts);
    // An employer asking about experience means work: a personal project answers only when no work story does, or when asked for.
    const ranked = SIDE.test(q) ? all : [...all.filter((c) => c.kind !== "project"), ...all.filter((c) => c.kind === "project")];
    // The best chapter, and a second only when it is nearly as good a fit.
    for (const c of ranked.slice(0, 2).filter((c, n) => n === 0 || c.total >= ranked[0].total * 0.85)) {
      const all = ix.entries.map((e, i) => ({ e, i })).filter(({ e }) => e.chapter === c.chapter && e.passage);
      const would = WOULD.test(q);
      const lead = !would && ix.chapters.get(c.chapter)?.headed ? all.find(({ e }) => e.passage!.lead) : undefined;
      const fit = all.filter(({ i }) => c.score[i] > 0 && i !== lead?.i).sort((a, b) => c.score[b.i] * (b.e.early ? 1.35 : 1) - c.score[a.i] * (a.e.early ? 1.35 : 1));
      // Found by a signpost alone, a chapter is told from its opening.
      const opening = would ? [] : all.filter(({ e, i }) => e.early && i !== lead?.i && !fit.some((f) => f.i === i));
      let used = 0;
      for (const { e, i } of [...(lead ? [lead] : []), ...fit, ...opening]) {
        const w = words(e.passage!.text);
        if (used && used + w > perQuery) continue;
        used += w;
        if (!order.includes(i)) order.push(i);
        asked.set(i, [...new Set([...(asked.get(i) ?? []), qi])]);
      }
    }
  }
  const picked: number[] = [];
  let total = 0;
  for (const i of order) {
    const w = words(ix.entries[i].passage!.text);
    if (picked.length && total + w > budget) continue;
    picked.push(i);
    total += w;
  }
  if (!picked.length) return none;

  const found = picked.map((i) => ix.entries[i].passage!);
  const chapters = [...new Set(found.map((p) => p.chapter))].map((k) => ix.chapters.get(k)!).filter(Boolean);
  const boundaries: string[] = [];
  for (const c of chapters) for (const line of c.cautions) boundaries.push(`[${c.title}] ${line}`);
  const flagged = new Set(chapters.filter((c) => c.cautions.some((l) => l.startsWith("Not established"))).map((c) => `${c.doc}#${c.number}`));
  const rare = (t: string) => (ix.df.get(t) ?? 0) <= Math.max(8, Math.round(ix.entries.length * 0.04));
  const held: Held[] = [];
  for (const g of ix.guards) {
    const mine = found.filter((p) => p.doc === g.doc);
    if (!mine.length) continue;
    const text = mine.map((p) => `${p.path} ${p.text}`).join("\n");
    const have = new Set(tokens(text));
    const figures = new Set(canon(text));
    const topic = tokens(g.topic);
    const wordsOf = topic.filter((t) => /[a-z]/.test(t));
    // An unsettled fact concerns these passages if it names their chapter, or its whole subject appears in them
    // (a rare word among them), or a figure it disputes does, next to a rare word of its subject.
    const named = chapters.some((c) => c.doc === g.doc && c.number !== null && g.refs.includes(c.number))
      || chapters.some((c) => c.doc === g.doc && c.headed && tokens(g.topic.split(",")[0]).length > 0 && tokens(g.topic.split(",")[0]).every((t) => tokens(c.title).includes(t)));
    const subject = topic.length > 0 && topic.every((t) => have.has(t)) && topic.some(rare);
    const figure = g.held.some((f) => figures.has(f)) && (!wordsOf.length || wordsOf.some((t) => have.has(t) && (rare(t) || !wordsOf.some(rare))));
    // A row that names its chapter ("S6", "7. KYB Donut") is about that chapter and no other.
    if (g.refs.length ? !named : !named && !subject && !figure) continue;
    // The same gap is usually noted in the chapter itself; once is enough.
    if (!(g.line.includes("not established") && g.refs.some((n) => flagged.has(`${g.doc}#${n}`)))) boundaries.push(g.line);
    // "10M" is invoices in one story and devices in another: a held figure is the one said next to its subject.
    const near = wordsOf.some(rare) ? wordsOf.filter(rare) : wordsOf;
    for (const f of g.held) held.push({ figure: f, near });
  }
  return { passages: found, asked: picked.map((i) => asked.get(i) ?? []), boundaries: [...new Set(boundaries)].slice(0, 30), held };
}

/**
 * Takes out the sentences of an answer that state a figure the candidate's own records disagree on.
 * What is left is the same answer without the disputed number; if too little is left, nothing is.
 */
export function withhold(answer: string, held: Held[]): { text: string; removed: string[] } {
  if (!held.length) return { text: answer, removed: [] };
  const removed = new Set<string>();
  const paragraphs = answer.split(/\n\n/).map((p) => sentences(p.replace(/\n/g, " ")).filter((s) => {
    const figures = new Set(canon(s));
    const said = new Set(tokens(s));
    const hit = held.filter((h) => figures.has(h.figure) && (!h.near.length || h.near.some((t) => said.has(t))));
    hit.forEach((h) => removed.add(h.figure));
    return !hit.length;
  }).join(" ")).filter(Boolean);
  const text = paragraphs.join("\n\n").trim();
  return { text: removed.size && words(text) < 12 ? "" : text, removed: [...removed] };
}

/** Everything a document holds back, for showing its owner. */
export const guards = (doc: Doc): Guard[] => cut(doc).guards;
export const cautions = (doc: Doc): number => [...cut(doc).chapters.values()].reduce((n, c) => n + c.cautions.length, 0);
