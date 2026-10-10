import type { Profile } from "@kestrel/shared";
import { LEVEL_YEARS, classifyTitle, seniority } from "./roles";
import { termsIn } from "./lexicon";

/**
 * Fit scoring. Deterministic and explainable on purpose: every point comes
 * from something we can show the candidate (title, level, skills, location),
 * and hard blockers are surfaced as flags rather than buried in a number.
 */

export interface Signals {
  /** Posting says it will not sponsor / requires existing authorization. */
  noSponsorship: boolean;
  /** Posting says sponsorship is available. */
  sponsors: boolean;
  /** Citizenship or clearance required. */
  clearance: boolean;
  mba: boolean;
  technicalDegree: boolean;
  minYears: number | null;
}

export function signals(description: string): Signals {
  const d = description;
  const years = [...d.matchAll(/(\d{1,2})\+?\s*(?:-\s*\d{1,2}\s*)?(?:\+\s*)?years?(?:'| of)?\s+(?:of\s+)?(?:relevant |professional |product |related |industry |work )*experience/gi)].map((m) => Number(m[1])).filter((n) => n > 0 && n < 25);
  return {
    noSponsorship: /(not|unable to|cannot|can't|won't|will not|do not|does not)\s+(be able to\s+)?(provide|offer|sponsor)\w*\s*(visa|work|immigration|employment)?\s*sponsor|without (the need for )?(visa |employer |current or future )?sponsorship|no (visa )?sponsorship/i.test(d),
    sponsors: /(visa|immigration) sponsorship (is )?(available|offered|provided)|we (do )?sponsor (visas|work)|sponsor(s|ship)? (h-?1b|work visas)/i.test(d),
    clearance: /security clearance|u\.?s\.? citizen(ship)? (is )?required|must be a u\.?s\.? citizen|\bts\/sci\b|secret clearance/i.test(d),
    mba: /\bmba\b/i.test(d),
    technicalDegree: /(bs|ms|bachelor'?s?|master'?s?|degree) (degree )?in (computer science|engineering|a technical|a quantitative)|technical (degree|background)|computer science (degree|or)/i.test(d),
    minYears: years.length ? Math.min(...years) : null,
  };
}

export type FitBand = "strong" | "good" | "stretch" | "low";

export interface Fit {
  score: number; // 0..100
  band: FitBand;
  matched: string[];
  missing: string[];
  reasons: string[];
  flags: string[];
}

const tokens = (s: string) => new Set(s.toLowerCase().replace(/[^a-z0-9+ ]+/g, " ").split(/\s+/).filter((t) => t.length > 1 && !["of", "and", "the", "for", "to", "in"].includes(t)));

function titleAffinity(job: string, wanted: string[]): number {
  const jt = tokens(job);
  let best = 0;
  for (const w of wanted) {
    const wt = tokens(w);
    if (!wt.size) continue;
    let inter = 0;
    for (const t of wt) if (jt.has(t)) inter++;
    best = Math.max(best, inter / wt.size);
  }
  return best;
}

export interface Precomputed { wanted: string[]; sig: Signals }

/** The posting-side half of scoring; cache it per job, it does not depend on the candidate. */
export function precompute(job: { title: string; description: string }): Precomputed {
  return { wanted: termsIn(`${job.title}\n${job.description}`).filter((t) => t !== "MBA" && t !== "CS degree"), sig: signals(job.description) };
}

export function scoreJob(
  job: { title: string; family: string; level: number; location: string; remote: boolean; description: string },
  profile: Profile,
  families: string[],
  pre: Precomputed = precompute(job),
): Fit {
  const reasons: string[] = [];
  const flags: string[] = [];
  const sig = pre.sig;
  const profileText = [profile.basics.headline, profile.basics.summary, profile.skills.join(", "), ...profile.experience.flatMap((e) => [e.title, ...e.bullets])].join("\n");

  // 1. Role (35): is this the kind of job the candidate wants?
  const past = profile.experience.map((e) => e.title).filter(Boolean);
  const affinity = Math.max(titleAffinity(job.title, profile.preferences.titles), 0.8 * titleAffinity(job.title, past));
  const inFamily = families.includes(job.family);
  const sameFamilyAsPast = past.some((t) => classifyTitle(t) === job.family);
  let role = inFamily ? 20 : 4;
  role += Math.round(affinity * 10);
  if (sameFamilyAsPast) { role += 5; reasons.push("You have held this kind of role before"); }
  role = Math.min(35, role);

  // 2. Skills (35): overlap between what the posting asks for and what the resume shows.
  const wanted = pre.wanted;
  const have = new Set(termsIn(profileText));
  const matched = wanted.filter((t) => have.has(t));
  const missing = wanted.filter((t) => !have.has(t));
  const skills = wanted.length ? Math.round((matched.length / wanted.length) * 35) : 14;
  if (matched.length) reasons.push(`${matched.length} of ${wanted.length} things this posting asks for appear in your profile`);

  // 3. Level (15)
  const yrs = profile.extras.yearsExperience ?? estimateYears(profile);
  const [lo, hi] = LEVEL_YEARS[job.level] ?? [0, 40];
  const need = sig.minYears ?? lo;
  let level = 15;
  if (yrs < need - 1) { level = yrs < need - 3 ? 2 : 8; flags.push(`Asks for ${need}+ years; your profile shows about ${yrs}`); }
  else if (yrs > hi + 4) { level = 9; reasons.push("You may be senior for this level"); }
  else reasons.push("Level lines up with your experience");

  // 4. Location (10)
  const prefs = profile.preferences.locations.map((l) => l.toLowerCase());
  const loc = job.location.toLowerCase();
  let location = 5;
  if (job.remote && (profile.preferences.workMode === "remote" || profile.preferences.workMode === "any" || prefs.includes("remote"))) location = 10;
  else if (prefs.some((p) => p !== "remote" && loc.includes(p)) || (profile.basics.city && loc.includes(profile.basics.city.toLowerCase()))) location = 10;
  else if (!prefs.length) location = 7;
  else if (profile.preferences.workMode === "remote" && !job.remote) { location = 1; flags.push("Not listed as remote"); }

  // 5. Credentials (5): degrees the posting names that the candidate holds.
  const edu = profile.education.map((e) => `${e.degree} ${e.field}`).join(" ").toLowerCase();
  const hasMba = /mba|business administration/.test(edu);
  const hasTech = /computer|engineering|mathematics|statistics|physics|data science/.test(edu);
  let cred = 2;
  if (sig.mba && hasMba) { cred += 2; reasons.push("Posting mentions an MBA — you have one"); }
  if (sig.technicalDegree && hasTech) { cred += 2; reasons.push("Posting wants a technical degree — you have one"); }
  if (sig.technicalDegree && !hasTech) flags.push("Posting asks for a technical degree");
  cred = Math.min(5, cred);

  // Hard blockers: shown prominently and capped, because no amount of keyword overlap fixes them.
  if (sig.noSponsorship && profile.eligibility.needsSponsorship === "yes") flags.unshift("Posting says no visa sponsorship");
  if (sig.clearance) flags.unshift("Requires citizenship or a security clearance");
  if (sig.sponsors && profile.eligibility.needsSponsorship === "yes") reasons.push("Posting says sponsorship is available");

  let score = role + skills + level + location + cred;
  if (flags.some((f) => /no visa sponsorship/.test(f))) score = Math.min(score, 35);
  const band: FitBand = score >= 72 ? "strong" : score >= 58 ? "good" : score >= 42 ? "stretch" : "low";
  return { score, band, matched, missing: missing.slice(0, 8), reasons, flags };
}

export function estimateYears(profile: Profile): number {
  const starts = profile.experience.map((e) => Number(e.startDate.slice(0, 4))).filter((y) => y > 1970);
  return starts.length ? Math.max(0, new Date().getFullYear() - Math.min(...starts)) : 0;
}
