import { perPeriod, salaryRange, type Profile } from "@kestrel/shared";
import { estimateYears } from "../jobs/match";

/**
 * What the agent's model is told up front, worked out here rather than left to it: today's date, the record's own
 * figures in every shape a form asks for them (years, pay per year, month and hour, the phone's spellings), and what the
 * posting itself states (its pay range, travel, work modes, minimum years). A model that has to do this arithmetic does
 * it differently each time; the stand-in (mock.ts) and the filler do it this way.
 */

/** The pay range a posting states ("$150,000 – $190,000", "$150K-$190K"), per year; null when it states none. */
export function postedRange(description: string): [number, number] | null {
  const m = /\$\s?(\d{2,3}(?:,\d{3})+|\d{2,3}(?:\.\d)?\s?[kK])\s*(?:-|–|—|to)\s*\$?\s?(\d{2,3}(?:,\d{3})+|\d{2,3}(?:\.\d)?\s?[kK])/.exec(description);
  if (!m) return null;
  const n = (x: string) => (/k$/i.test(x.trim()) ? parseFloat(x) * 1000 : Number(x.replace(/,/g, "")));
  const [a, b] = [n(m[1]), n(m[2])];
  return a >= 20000 && b >= a ? [a, b] : null;
}

/** The words of a work-arrangement option or a posting, by work mode (the stand-in's MODE). */
export const WORK_MODE: Record<"any" | "remote" | "hybrid" | "onsite", RegExp> = {
  any: /\bno preference\b|\bany\b|\bflexible\b|open to (all|any|either)|\bno strong preference\b/i,
  remote: /\bremote\b|work from home|\bwfh\b/i,
  hybrid: /\bhybrid\b/i,
  onsite: /\bin[- ]office\b|\bon-?site\b|\bin[- ]person\b|office full[- ]time/i,
};

/** The travel a posting asks for ("up to 25% travel", "travel … 10%"), as a number; null when it says none. */
export function postedTravel(description: string): number | null {
  const m = /(\d{1,3})\s*%[^.]{0,40}\btravel|\btravel\w*[^.]{0,60}?(\d{1,3})\s*%/i.exec(description);
  return m ? Number(m[1] ?? m[2]) : null;
}

/** The highest number of years of experience a posting asks for ("5+ years of product experience"). */
export function postedYears(description: string): number | null {
  const d = description.replace(/\s+/g, " ");
  const asked = [...d.matchAll(/(\d{1,2})\s*\+?\s*(?:or more |plus )?years?(?: of)?[^.;]{0,80}?experience/gi)].map((m) => Number(m[1])).filter((n) => n > 0 && n < 30);
  return asked.length ? Math.max(...asked) : null;
}

export interface PostingFacts { payRange?: [number, number]; travelPct?: number; workModes: string[]; minYears?: number; degreeRequired?: string }

/** What the posting states, read from all of it (the head and the tail: pay ranges sit at the end of long postings). */
export function postingFacts(description: string): PostingFacts {
  const d = description.replace(/\s+/g, " ");
  const pay = postedRange(d);
  const travel = postedTravel(d);
  const years = postedYears(d);
  const degree = /(master'?s?|\bmba\b)[^.;]{0,40}\brequired|required[^.;]{0,40}(master'?s?|\bmba\b)/i.test(d) ? "master's"
    : /\b(bachelor'?s?|\bb\.?s\.?\b|\bb\.?a\.?\b|undergraduate degree|degree in)\b/i.test(d) ? "bachelor's" : undefined;
  return {
    ...(pay ? { payRange: pay } : {}),
    ...(travel !== null ? { travelPct: travel } : {}),
    workModes: (["hybrid", "remote", "onsite"] as const).filter((m) => WORK_MODE[m].test(d)),
    ...(years !== null ? { minYears: years } : {}),
    ...(degree ? { degreeRequired: degree } : {}),
  };
}

/** The posting's facts as one line for the model ("payRange 150000-190000; travel 25%; offers hybrid; minimum years 5"). */
export function postingLine(f: PostingFacts): string {
  return [
    f.payRange ? `payRange: ${f.payRange[0]}-${f.payRange[1]}` : "payRange: none stated",
    f.travelPct !== undefined ? `travel: ${f.travelPct}%` : "travel: none stated",
    f.workModes.length ? `offers: ${f.workModes.join("/")}` : "offers: not stated",
    f.minYears !== undefined ? `minimum years: ${f.minYears}` : "",
    f.degreeRequired ? `degree: ${f.degreeRequired}` : "",
  ].filter(Boolean).join("; ");
}

/** The description as the model reads it: on one line, and above 4000 characters its head and its tail (where pay sits). */
export function jobText(d: string): string {
  const t = d.replace(/\s+/g, " ").trim();
  return t.length > 4000 ? `${t.slice(0, 3000)} … ${t.slice(-1000)}` : t;
}

/** The phone in the shapes forms ask for: all its digits, the last ten, (xxx) xxx-xxxx and xxx-xxx-xxxx. */
export function phoneVariants(phone: string): string[] {
  const digits = phone.replace(/\D/g, "");
  if (digits.length < 7) return digits ? [digits] : [];
  const ten = digits.slice(-10);
  const out = [digits, ten];
  if (ten.length === 10) out.push(`(${ten.slice(0, 3)}) ${ten.slice(3, 6)}-${ten.slice(6)}`, `${ten.slice(0, 3)}-${ten.slice(3, 6)}-${ten.slice(6)}`);
  return [...new Set(out)];
}

const ym = (s: string) => /^(\d{4})(?:-(\d{1,2}))?/.exec((s || "").trim());

/** The record's own figures, worked out once, as the filler and the stand-in work them out. */
export function recordFacts(p: Profile, today: Date = new Date()) {
  const iso = today.toISOString().slice(0, 10);
  const r = salaryRange(p);
  const cur = p.experience.find((e) => e.current) ?? p.experience[0];
  const finished = (end: string) => {
    const m = ym(end);
    return !!m && new Date(Number(m[1]), Number(m[2] ?? 12) - 1, 1) <= today;
  };
  const degree = (e: Profile["education"][number]) => [e.degree, e.field ? `in ${e.field}` : "", e.school ? `(${e.school})` : ""].filter(Boolean).join(" ");
  const b = p.basics;
  return {
    today: iso,
    years: { total: p.extras.yearsExperience ?? estimateYears(p) },
    ...(r ? {
      pay: {
        currency: r.currency,
        annualMin: r.min, annualMax: r.max,
        monthlyMin: perPeriod(r.min, "month"), monthlyMax: perPeriod(r.max, "month"),
        hourlyMin: perPeriod(r.min, "hour"), hourlyMax: perPeriod(r.max, "hour"),
      },
    } : {}),
    location: [b.city, b.region, b.country].filter(Boolean).join(", "),
    ...(cur ? { currentEmployer: { company: cur.company, title: cur.title, since: cur.startDate } } : {}),
    degreesCompleted: p.education.filter((e) => e.degree?.trim() && finished(e.endDate)).map(degree),
    degreesInProgress: p.education.filter((e) => e.degree?.trim() && !finished(e.endDate) && !!e.endDate).map(degree),
    languages: (p.extras.languages ?? []).map((x) => x.trim()).filter(Boolean),
    phone: phoneVariants(b.phone || ""),
  };
}
export type RecordFacts = ReturnType<typeof recordFacts>;
