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
      /**
       * Tick the acknowledgements a form will not proceed without: "I have read the privacy notice",
       * "the information is accurate", terms and agreements, a typed-name signature.
       */
      acknowledge: YesNo.nullable().default(null),
      /** Name to give when asked who referred you; "NA" (or similar) also answers "were you referred?" with No. */
      referredBy: z.string().default(""),
    })
    .prefault({}),
  demographics: z
    .object({
      gender: Gender.nullable().default(null),
      race: Race.nullable().default(null),
      hispanic: YesNoDecline.nullable().default(null),
      veteran: YesNoDecline.nullable().default(null),
      disability: YesNoDecline.nullable().default(null),
    })
    .prefault({}),
  extras: z
    .object({
      salaryExpectation: z.string().default(""),
      noticePeriod: z.string().default(""),
      earliestStart: z.string().default(""),
      howHeard: z.string().default(""),
      willingToRelocate: YesNo.nullable().default(null),
      yearsExperience: z.number().nullable().default(null),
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
