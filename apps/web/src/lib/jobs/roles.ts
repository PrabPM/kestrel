/**
 * Role families: how postings are grouped so a person can say what they are
 * looking for. Kestrel is for any job seeker — which families someone follows,
 * which titles they rule out and how senior they go all live in their own
 * profile, not here.
 */

export interface Family {
  id: string;
  label: string;
  short: string;
  blurb: string;
  /** Matched against the job title only; descriptions mention every function. */
  title: RegExp;
  not?: RegExp;
}

const NOT_PRODUCT = /product (marketing|design|designer|counsel|analyst|support|specialist|engineer|security|sales)|production|by-?product/i;

/** Order matters: the first family whose pattern matches wins, so specific families come first. */
export const FAMILIES: Family[] = [
  {
    id: "ai_product", label: "AI product management", short: "AI PM", blurb: "Product roles that own models, agents, evals or AI platforms",
    title: /(product (manager|lead|owner)|\bpm\b|head of product|director,? (of )?product).*(\bai\b|\bml\b|machine learning|llm|gen ?ai|agent|model|inference|eval)|(\bai\b|\bml\b|machine learning|llm|gen ?ai|agentic|applied ai).*(product (manager|lead|owner)|\bpm\b)/i,
    not: NOT_PRODUCT,
  },
  { id: "product_marketing", label: "Product marketing", short: "PMM", blurb: "Positioning, launches and go-to-market", title: /product marketing|\bpmm\b|go[- ]to[- ]market (manager|lead|strategy)/i },
  {
    id: "product", label: "Product management", short: "PM", blurb: "Core, platform, growth and technical product managers",
    title: /product (manager|management|lead|owner)|\b(apm|gpm)\b|head of product|(director|vp|vice president),? (of )?product|chief product|principal product|group product/i,
    not: NOT_PRODUCT,
  },
  {
    id: "tpm", label: "Program management", short: "TPM", blurb: "Technical and cross-functional program managers",
    title: /technical program manag|\btpm\b|program manager|engineering program|program lead|release manager|project manager/i,
    not: /marketing program|partner program manager|customer program/i,
  },
  {
    id: "fde", label: "Forward-deployed & solutions", short: "Solutions", blurb: "Forward-deployed engineers, solutions architects, sales engineers",
    title: /forward[- ]deployed|deployed engineer|deployment (strategist|engineer|lead)|solutions? (engineer|architect|consultant)|applied ai (engineer|architect)|customer engineer|implementation (engineer|lead|consultant|manager)|technical (deployment|solutions|account)|field engineer|sales engineer|ai (deployment|strategist|solutions)/i,
  },
  {
    id: "ml", label: "Machine learning & research", short: "ML", blurb: "ML engineers, research scientists, applied scientists",
    title: /machine learning|\bml\b (engineer|scientist|researcher)|research (scientist|engineer)|applied scientist|\bai\b (engineer|researcher|scientist)|deep learning|computer vision|\bnlp\b/i,
  },
  {
    id: "data", label: "Data & analytics", short: "Data", blurb: "Data scientists, analysts, analytics and data engineers",
    title: /data (scientist|analyst|engineer|science)|analytics (engineer|manager|lead)|business intelligence|\bbi\b (analyst|developer|engineer)|business analyst|quantitative (analyst|researcher)|statistician/i,
  },
  {
    id: "design", label: "Design & research", short: "Design", blurb: "Product, brand and UX designers; user researchers",
    title: /designer|design (lead|manager|director)|\bux\b|\bui\b|user research|content design|creative director/i,
  },
  {
    id: "security_it", label: "Security & IT", short: "Security", blurb: "Security engineers, GRC, IT and systems administration",
    title: /security (engineer|analyst|architect|researcher)|infosec|\bgrc\b|penetration|\bit\b (support|admin|manager|engineer|specialist)|system administrator|sysadmin|help ?desk/i,
  },
  {
    id: "engineering", label: "Software engineering", short: "Engineering", blurb: "Backend, frontend, mobile, infrastructure and engineering management",
    title: /software|engineer|developer|\bsde\b|\bswe\b|programmer|architect|\bsre\b|devops|engineering manager|full[- ]?stack|front[- ]?end|back[- ]?end|firmware/i,
  },
  {
    id: "growth", label: "Growth", short: "Growth", blurb: "Growth, lifecycle and monetization owners",
    title: /growth (product|manager|lead|marketing|strategist)|head of growth|(manager|lead|director),? (of )?growth|lifecycle (manager|marketing|lead)|monetization|retention (manager|lead)|self[- ]serve/i,
    not: /growth equity|account executive/i,
  },
  {
    id: "marketing", label: "Marketing & communications", short: "Marketing", blurb: "Brand, content, demand generation, communications",
    title: /marketing|communications|\bpr\b|public relations|content (strategist|manager|lead|writer)|copywriter|brand (manager|lead)|demand gen|social media|community manager|events? manager/i,
  },
  {
    id: "sales", label: "Sales & partnerships", short: "Sales", blurb: "Account executives, business development, partnerships",
    title: /account executive|sales|business development|\b(bdr|sdr)\b|partnerships?|partner manager|revenue (operations|manager)|deal desk/i,
  },
  {
    id: "customer", label: "Customer success & support", short: "Customer", blurb: "Customer success, account management and support",
    title: /customer success|customer (support|experience|service)|account manager|support (engineer|specialist|agent|lead|manager)|technical support|onboarding (manager|specialist)|renewals/i,
  },
  {
    id: "strategy_ops", label: "Strategy & operations", short: "Strategy & Ops", blurb: "Strategy, BizOps, product ops, chief of staff",
    title: /product op(eration)?s|strategy (and|&) operations|strategy & ops|biz ?ops|business operations|chief of staff|strategic (initiatives|programs|operations|finance)|corporate strategy|strategy (manager|lead|associate)|consultant/i,
  },
  {
    id: "finance", label: "Finance & accounting", short: "Finance", blurb: "FP&A, accounting, treasury, tax",
    title: /financ|accountant|accounting|controller|fp&a|treasury|\btax\b|payroll|audit|investor relations|procurement/i,
  },
  {
    id: "people", label: "People & recruiting", short: "People", blurb: "Recruiters, HR business partners, people operations",
    title: /recruit|talent (acquisition|partner|sourcer)|sourcer|people (ops|operations|partner|business)|human resources|\bhr\b|compensation|learning (and|&) development/i,
  },
  {
    id: "legal", label: "Legal, policy & compliance", short: "Legal", blurb: "Counsel, compliance, policy and risk",
    title: /counsel|legal|compliance|paralegal|\bpolicy\b|regulatory|\brisk\b|privacy (manager|officer|program)|trust (and|&) safety/i,
  },
  {
    id: "operations", label: "Operations & supply chain", short: "Operations", blurb: "Operations, logistics, facilities and administration",
    title: /operations|logistics|supply chain|warehouse|facilit|workplace|executive assistant|administrative|office manager|coordinator|technician|manufactur|quality (assurance|control)/i,
  },
];

export const OTHER: Family = { id: "other", label: "Other roles", short: "Other", blurb: "Everything that fits no family above", title: /.*/ };
export const FAMILY_IDS = [...FAMILIES.map((f) => f.id), OTHER.id];
export const familyById = (id: string) => (id === OTHER.id ? OTHER : FAMILIES.find((f) => f.id === id));

export function classifyTitle(title: string): string {
  for (const f of FAMILIES) {
    if (f.title.test(title) && !(f.not && f.not.test(title))) return f.id;
  }
  return OTHER.id;
}

/** 0 intern/associate · 1 mid · 2 senior · 3 staff/principal/lead · 4 group/director · 5 VP+ */
export function seniority(title: string): number {
  const t = title.toLowerCase();
  if (/\b(vp|vice president|chief|cpo|cto|cfo|svp|evp)\b|head of/.test(t)) return 5;
  if (/\b(director|group product|gpm)\b/.test(t)) return 4;
  if (/\b(staff|principal|lead|sr\.? staff)\b/.test(t)) return 3;
  if (/\b(senior|sr\.?|iii)\b/.test(t)) return 2;
  if (/\b(intern|internship|associate|apm|junior|jr\.?|new grad|graduate|entry|rotational|apprentice|i)\b/.test(t)) return 0;
  return 1;
}

export const LEVEL_LABELS = ["Entry", "Mid-level", "Senior", "Staff / Principal", "Director", "VP+"];

/** Years of experience a level usually asks for — used to sanity-check fit, never to hide jobs. */
export const LEVEL_YEARS: Array<[number, number]> = [[0, 2], [2, 5], [5, 9], [8, 14], [10, 20], [14, 40]];

const companyKey = (s: string) => s.toLowerCase().replace(/\(.*?\)/g, " ").replace(/[.,]/g, " ").replace(/\b(inc|llc|ltd|corp|corporation|co|company|technologies|technology|labs|holdings|group)\b/g, " ").replace(/[^a-z0-9]+/g, "");

/** A lookup for a person's excluded employers. "Gusto, Inc." and "gusto" are the same company. */
export function companyExcluder(list: string[]): (company: string) => boolean {
  const keys = new Set(list.map(companyKey).filter(Boolean));
  return (company) => keys.size > 0 && keys.has(companyKey(company));
}

/** Whole-word, case-insensitive match of a person's "never show me these" title phrases. */
export function titleExcluded(title: string, phrases: string[]): boolean {
  const t = ` ${title.toLowerCase().replace(/[^a-z0-9+#&]+/g, " ")} `;
  return phrases.some((p) => {
    const needle = p.toLowerCase().replace(/[^a-z0-9+#&]+/g, " ").trim();
    return !!needle && t.includes(` ${needle} `);
  });
}
