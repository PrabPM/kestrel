import type { Profile } from "@kestrel/shared";
import { LEVEL_YEARS, classifyTitle, seniority } from "./roles";
import { termsIn } from "./lexicon";
import { countryOf, homeCountry } from "./place";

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
export const bandOf = (score: number): FitBand => (score >= 72 ? "strong" : score >= 58 ? "good" : score >= 42 ? "stretch" : "low");

export interface Fit {
  score: number; // 0..100
  band: FitBand;
  matched: string[];
  missing: string[];
  reasons: string[];
  flags: string[];
  /** The model's rating, when there is one (jobs/rate.ts). */
  ai?: { score: number; reason: string };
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

export interface Precomputed { wanted: string[]; sig: Signals; country?: string | null }

/** The posting-side half of scoring; cache it per job, it does not depend on the candidate. */
export function precompute(job: { title: string; description: string; location?: string }): Precomputed {
  return { wanted: termsIn(`${job.title}\n${job.description}`).filter((t) => t !== "MBA" && t !== "CS degree"), sig: signals(job.description), country: countryOf((job as { location?: string }).location ?? "", job.title) };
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
  // Smoothed toward 40%, the score of a posting that names nothing: "1 of 1" is thin evidence, "11 of 14" is not.
  const skills = Math.round(((matched.length + 0.8) / (wanted.length + 2)) * 35);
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

  // A role in another country is one the candidate cannot simply take: authorization to work is per country.
  // Unless they have asked for that place by name, it is flagged and kept out of the strong bands.
  const home = homeCountry(profile.basics.country);
  const where = pre.country === undefined ? countryOf(job.location, job.title) : pre.country;
  const abroad = !!(home && where && where !== home && !prefs.some((p) => p !== "remote" && (loc.includes(p) || p.includes(where.toLowerCase()))));
  if (abroad) { location = 0; flags.unshift(`Based in ${where}, outside ${home}`); }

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
  // Told apart by what the candidate already has: a cleared candidate is not warned at all, and a U.S. citizen
  // only about the clearance (citizenship is met). Before, a U.S. citizen was told the role "requires citizenship".
  if (sig.clearance && profile.eligibility.holdsClearance !== "yes") {
    flags.unshift(profile.eligibility.usCitizen === "yes" ? "May require a security clearance you do not hold yet" : "Requires citizenship or a security clearance");
  }
  if (sig.sponsors && profile.eligibility.needsSponsorship === "yes") reasons.push("Posting says sponsorship is available");

  const score = Math.min(role + skills + level + location + cred, ceilingFor(flags));
  return { score, band: bandOf(score), matched, missing: missing.slice(0, 8), reasons, flags };
}

/** The most a posting with these blockers may score, however it is rated or nudged afterwards. */
export function ceilingFor(flags: string[]): number {
  if (flags.some((f) => /no visa sponsorship/.test(f))) return 35;
  if (flags.some((f) => /^Based in .*, outside /.test(f))) return 40;
  return 100;
}

export function estimateYears(profile: Profile): number {
  const starts = profile.experience.map((e) => Number(e.startDate.slice(0, 4))).filter((y) => y > 1970);
  return starts.length ? Math.max(0, new Date().getFullYear() - Math.min(...starts)) : 0;
}
