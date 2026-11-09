import { ProfileSchema, normalizeQuestion, type Profile, type SavedAnswer } from "@kestrel/shared";

/** A fictional candidate used by every test and by the demo seed. */
export const profile: Profile = ProfileSchema.parse({
  basics: {
    firstName: "Maya", lastName: "Raman", email: "maya.raman@example.com", phone: "4155550134",
    address: "500 Example Street", city: "San Francisco", region: "California", postalCode: "94107", country: "United States",
    linkedin: "https://www.linkedin.com/in/maya-raman-example", github: "https://github.com/maya-raman-example",
    portfolio: "https://mayaraman.example.com", headline: "Senior Product Manager, AI platforms",
  },
  experience: [
    {
      company: "Northwind Labs", title: "Senior Product Manager", location: "San Francisco, CA", startDate: "2022-03", endDate: "", current: true,
      bullets: ["Led the 0→1 launch of an LLM evaluation product adopted by 140 enterprise teams", "Grew weekly active workspaces 3.2x in 12 months through onboarding experiments"],
    },
    {
      company: "Contoso Cloud", title: "Product Manager", location: "Seattle, WA", startDate: "2019-07", endDate: "2022-02", current: false,
      bullets: ["Owned the usage-based billing roadmap across 4 engineering teams", "Cut time-to-first-invoice from 9 days to 2"],
    },
  ],
  education: [
    { school: "Stanford University", degree: "Master of Business Administration", field: "Business Administration", startDate: "2017", endDate: "2019", gpa: "3.8" },
    { school: "University of Illinois Urbana-Champaign", degree: "Master of Science", field: "Computer Science", startDate: "2014", endDate: "2016", gpa: "3.9" },
  ],
  skills: ["Product strategy", "SQL", "A/B testing", "Roadmapping", "LLM evaluation", "Python", "Pricing", "User research"],
  preferences: { titles: ["Senior Product Manager", "AI Product Manager", "Technical Program Manager"], locations: ["San Francisco", "Remote"], workMode: "any" },
  eligibility: { authorizedToWork: "yes", needsSponsorship: "no", over18: "yes" },
  standing: { previouslyEmployed: "no", acceptsMarketing: "no" },
  demographics: { gender: "female", race: "asian", hispanic: "no", veteran: "no", disability: "decline" },
  extras: { salaryExpectation: "190000", noticePeriod: "2 weeks", earliestStart: "2 weeks after offer", howHeard: "Company careers page", willingToRelocate: "yes", yearsExperience: 7 },
});

export const remember = (id: string, question: string, answer: string, kind: "text" | "choice" = "text", company?: string): SavedAnswer => ({
  id, question, normalized: normalizeQuestion(question, company), answer, kind, source: "user",
});

export const answers: SavedAnswer[] = [
  remember("a1", "Why do you want to work at Stripe?", "I have spent five years building billing and developer platforms, and Stripe is where that craft is taken most seriously.", "text", "Stripe"),
  remember("a2", "Have you previously worked for this company?", "No", "choice"),
  remember("a3", "Are you currently located in the US?", "Yes", "choice"),
];
