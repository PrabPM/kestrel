import { z } from "zod";

/**
 * The candidate profile is the single source of truth for autofill.
 *
 * Two sections are deliberately separate from everything else:
 *  - `eligibility` (work authorization, sponsorship, age)
 *  - `demographics` (voluntary EEO self-identification)
 * They are only ever set by the user, by hand. Nothing in the product infers
 * them, and `null` means "not answered" — the autofill engine leaves the
 * field alone and flags it instead of guessing.
 */

export const YesNo = z.enum(["yes", "no"]);
export type YesNo = z.infer<typeof YesNo>;

export const Gender = z.enum(["male", "female", "non_binary", "decline"]);
export const Orientation = z.enum(["heterosexual", "gay_lesbian", "bisexual", "queer", "asexual", "other", "decline"]);
export const Race = z.enum([
  "american_indian",
  "asian",
  "black",
  "hispanic",
  "pacific_islander",
  "white",
  "two_or_more",
  "decline",
]);
export const YesNoDecline = z.enum(["yes", "no", "decline"]);

export const ExperienceSchema = z.object({
  company: z.string().default(""),
  title: z.string().default(""),
  location: z.string().default(""),
  /** YYYY-MM, or "" when unknown */
  startDate: z.string().default(""),
  endDate: z.string().default(""),
  current: z.boolean().default(false),
  bullets: z.array(z.string()).default([]),
});
export type Experience = z.infer<typeof ExperienceSchema>;

export const EducationSchema = z.object({
  school: z.string().default(""),
  degree: z.string().default(""),
  field: z.string().default(""),
  startDate: z.string().default(""),
  endDate: z.string().default(""),
  gpa: z.string().default(""),
});
export type Education = z.infer<typeof EducationSchema>;

export const ProfileSchema = z.object({
  basics: z
    .object({
      firstName: z.string().default(""),
      lastName: z.string().default(""),
      preferredName: z.string().default(""),
      pronouns: z.string().default(""),
      email: z.string().default(""),
      phone: z.string().default(""),
      address: z.string().default(""),
      city: z.string().default(""),
      region: z.string().default(""),
      postalCode: z.string().default(""),
      country: z.string().default(""),
      linkedin: z.string().default(""),
      github: z.string().default(""),
      portfolio: z.string().default(""),
      twitter: z.string().default(""),
      headline: z.string().default(""),
      summary: z.string().default(""),
    })
    .prefault({}),
  experience: z.array(ExperienceSchema).default([]),
  education: z.array(EducationSchema).default([]),
  skills: z.array(z.string()).default([]),
  preferences: z
    .object({
      titles: z.array(z.string()).default([]),
      locations: z.array(z.string()).default([]),
      workMode: z.enum(["any", "remote", "hybrid", "onsite"]).default("any"),
      minSalary: z.number().nullable().default(null),
      /** Title words or phrases that rule a posting out ("director", "product marketing"). Whole-word match. */
      excludeTitles: z.array(z.string()).default([]),
      /** Employers never to show or apply to (already applied, not interested, known not to work). */
      excludeCompanies: z.array(z.string()).default([]),
      /** Hide postings that ask for more years of experience than this. */
      maxYearsRequired: z.number().nullable().default(null),
    })
    .prefault({}),
  eligibility: z
    .object({
      authorizedToWork: YesNo.nullable().default(null),
      needsSponsorship: YesNo.nullable().default(null),
      over18: YesNo.nullable().default(null),
      /** Answers "Are you a U.S. citizen?" only. Other countries' citizenship questions are never filled. */
      usCitizen: YesNo.nullable().default(null),
      /**
       * Export-control questions ("Are you a U.S. person: a citizen, permanent resident, refugee or asylee?").
       * Left unset, a candidate who said they are a U.S. citizen is taken to be one; nobody else is.
       */
      usPerson: YesNo.nullable().default(null),
      /** "Do you currently hold an active security clearance?" */
      holdsClearance: YesNo.nullable().default(null),
      /** "Are you willing and able to obtain a security clearance?" (or "eligible for" one). */
      clearanceWilling: YesNo.nullable().default(null),
      /** The country to give when a form asks for citizenship or nationality outright. Blank = ask me. */
      citizenship: z.string().default(""),
      /** "Are you also a citizen of another country?" / "Do you hold dual citizenship?" no = the one citizenship above only. */
      otherCitizenship: YesNo.nullable().default(null),
    })
    .prefault({}),
  /**
   * Standing answers to questions most employers ask in some form. Like
   * eligibility, they are set by the candidate and replayed as-is; null means
   * "ask me each time".
   */
  standing: z
    .object({
      previouslyEmployed: YesNo.nullable().default(null),
      relatedToEmployee: YesNo.nullable().default(null),
      acceptsMarketing: YesNo.nullable().default(null),
      worksOnsite: YesNo.nullable().default(null),
      /** "Are you willing to work remotely?" — the question some employers ask of remote roles. */
      worksRemote: YesNo.nullable().default(null),
      /**
       * Tick the acknowledgements a form will not proceed without: "I have read the privacy notice",
       * "the information is accurate", terms and agreements, a typed-name signature.
       */
      acknowledge: YesNo.nullable().default(null),
      /** Name to give when asked who referred you; "NA" (or similar) also answers "were you referred?" with No. */
      referredBy: z.string().default(""),
      /** "Are you bound by a non-compete, non-solicitation or similar agreement?" */
      nonCompete: YesNo.nullable().default(null),
      /** "If offered the job, will you consent to a background check (and drug screen)?" */
      backgroundCheck: YesNo.nullable().default(null),
      /** "Have you ever been convicted of a crime?" Asked less often than it used to be; never inferred. */
      conviction: YesNo.nullable().default(null),
      /** "Do you have a conflict of interest: a financial interest in, or close tie to, a client or competitor?" */
      conflictOfInterest: YesNo.nullable().default(null),
      /** "Have you been employed by the federal / U.S. government (in the last N years)?" Asked by procurement-minded employers. */
      governmentEmployee: YesNo.nullable().default(null),
      /**
       * "Has a regulator (the Federal Reserve, FINRA, the SEC, the FCA…) ever barred, disciplined or investigated you?"
       * Banks and brokers ask it. Answered only from this; any request for details is the candidate's.
       */
      regulatoryHistory: YesNo.nullable().default(null),
      /** "Have you ever been discharged, terminated or asked to resign from a position?" */
      discharged: YesNo.nullable().default(null),
      /** "Do you have a confidentiality / non-disclosure agreement with a current or former employer?" */
      confidentiality: YesNo.nullable().default(null),
      /** Accept a candidate arbitration agreement a form will not proceed without (Roblox). */
      arbitration: YesNo.nullable().default(null),
      /** May an employer use AI to screen or evaluate the application? yes = allow (and do not opt out). */
      aiScreening: YesNo.nullable().default(null),
      /**
       * Accept an employer's rule against AI use in interviews ("Candidates are prohibited from recording interviews, using
       * AI tools…": Santander). yes = accept. Never assumed: a rule covering the application itself is never accepted for them.
       */
      aiPolicy: YesNo.nullable().default(null),
      /** "Do you have a valid driver's license?" */
      driversLicense: YesNo.nullable().default(null),
    })
    .prefault({}),
  /**
   * The account employers' own sites ask for before they show their form (Workday, iCIMS, Oracle,
   * SuccessFactors, UKG…). With `signIn` set to yes, Kestrel creates that account and signs in to it,
   * instead of stopping at the page and waiting for the candidate. Only what names the account is kept
   * here. Its password never reaches Kestrel's servers: the extension holds it, in the candidate's browser.
   */
  account: z
    .object({
      signIn: YesNo.nullable().default(null),
      /** The email to register with; blank means the profile's own. */
      email: z.string().default(""),
      /** For the few sites that ask for a user name instead of an email. */
      username: z.string().default(""),
    })
    .prefault({}),
  demographics: z
    .object({
      gender: Gender.nullable().default(null),
      race: Race.nullable().default(null),
      hispanic: YesNoDecline.nullable().default(null),
      veteran: YesNoDecline.nullable().default(null),
      disability: YesNoDecline.nullable().default(null),
      /** "Do you identify as LGBTQ+?" and, declined, any question about sexual orientation. */
      lgbtq: YesNoDecline.nullable().default(null),
      transgender: YesNoDecline.nullable().default(null),
      /** "How do you identify your sexual orientation?" Unset, it follows `lgbtq` (No → heterosexual, declined → declined). */
      orientation: Orientation.nullable().default(null),
      /** What to answer where gender is declined but a required list offers no way to decline. Unset: the candidate chooses. */
      genderIfRequired: z.enum(["male", "female", "non_binary"]).nullable().default(null),
      /** The same for "Are you Hispanic or Latino?". */
      hispanicIfRequired: YesNo.nullable().default(null),
      /** Age in years, for surveys that ask an age band; or "decline". Unset, it is declined when gender is. */
      age: z.union([z.literal("decline"), z.number().int().min(14).max(100)]).nullable().default(null),
    })
    .prefault({}),
  extras: z
    .object({
      /** Free text from before the range existed ("190000", "150-200K"). Read only when the range is unset. */
      salaryExpectation: z.string().default(""),
      /** The pay the candidate is after, per year, in `salaryCurrency`. Forms asking per month or per hour are answered from it. */
      salaryMin: z.number().nullable().default(null),
      salaryMax: z.number().nullable().default(null),
      salaryCurrency: z.string().default("USD"),
      noticePeriod: z.string().default(""),
      earliestStart: z.string().default(""),
      howHeard: z.string().default(""),
      willingToRelocate: YesNo.nullable().default(null),
      /** "Will you require relocation assistance?" A separate question from being willing to move: many candidates who would move need no package. */
      needsRelocationAssistance: YesNo.nullable().default(null),
      yearsExperience: z.number().nullable().default(null),
      /** Languages the candidate speaks, as they would name them ("English", "Hindi"). No proficiency levels: those are theirs to give. */
      languages: z.array(z.string()).default([]),
      /** What to enter when a form asks for your current employer / title, if it should differ from your latest role. */
      currentCompany: z.string().default(""),
      currentTitle: z.string().default(""),
    })
    .prefault({}),
});
export type Profile = z.infer<typeof ProfileSchema>;

export const emptyProfile = (): Profile => ProfileSchema.parse({});

/** How complete is a profile for autofill purposes? Returns 0..1 plus what is missing. */
export function profileCompleteness(p: Profile): { score: number; missing: string[] } {
  const checks: Array<[string, boolean]> = [
    ["First name", !!p.basics.firstName],
    ["Last name", !!p.basics.lastName],
    ["Email", !!p.basics.email],
    ["Phone", !!p.basics.phone],
    ["City", !!p.basics.city],
    ["Country", !!p.basics.country],
    ["LinkedIn", !!p.basics.linkedin],
    ["Work experience", p.experience.length > 0],
    ["Education", p.education.length > 0],
    ["Skills", p.skills.length >= 3],
    ["Work authorization", p.eligibility.authorizedToWork !== null],
    ["Sponsorship answer", p.eligibility.needsSponsorship !== null],
  ];
  const missing = checks.filter(([, ok]) => !ok).map(([label]) => label);
  return { score: (checks.length - missing.length) / checks.length, missing };
}
