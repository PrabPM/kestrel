/**
 * Terms worth matching between a posting and a resume, across functions.
 * Each entry: canonical name → pattern. Kept specific on purpose; generic
 * words ("communication", "leadership") carry no signal.
 */
export const LEXICON: Array<[string, RegExp]> = [
  // engineering
  ["Java", /\bjava\b(?!script)/i], ["Go", /\bgolang\b|\bgo\b (services|developer|engineer|backend)/i], ["Rust", /\brust\b/i], ["C++", /c\+\+/i], ["C#/.NET", /c#|\.net\b/i],
  ["Ruby", /\bruby\b|rails/i], ["Swift/iOS", /\bswift\b|\bios\b/i], ["Kotlin/Android", /kotlin|android/i], ["Node.js", /node\.?js/i],
  ["Django/Flask/FastAPI", /django|flask|fastapi/i], ["Spring", /spring ?boot|\bspring\b framework/i], ["GraphQL", /graphql/i], ["Microservices", /microservices?/i],
  ["CI/CD", /ci\/cd|continuous (integration|delivery|deployment)/i], ["Terraform", /terraform|infrastructure as code/i], ["Observability", /observability|monitoring|prometheus|datadog|grafana/i],
  ["Testing", /unit tests?|test automation|\bqa\b|selenium|playwright|cypress/i], ["Databases", /postgres|mysql|mongodb|dynamodb|redis|\bnosql\b/i],
  // data & ML
  ["Spark", /\bspark\b|hadoop/i], ["Airflow/dbt", /airflow|\bdbt\b/i], ["PyTorch/TensorFlow", /pytorch|tensorflow|\bjax\b/i], ["NLP", /\bnlp\b|natural language/i],
  ["Computer vision", /computer vision/i], ["Experiment design", /experiment(al)? design|hypothesis test/i], ["Forecasting", /forecast/i], ["Excel", /\bexcel\b|spreadsheets?/i],
  // design
  ["Figma", /figma|sketch\b/i], ["Prototyping", /prototyp/i], ["Design systems", /design systems?/i], ["Interaction design", /interaction design|visual design|\bux\b/i],
  // marketing & sales
  ["Content marketing", /content (marketing|strategy)|copywriting/i], ["Brand", /\bbrand\b (strategy|marketing|identity)/i], ["Demand generation", /demand gen|lead gen|\babm\b/i],
  ["HubSpot/Marketo", /hubspot|marketo|braze|iterable/i], ["Salesforce", /salesforce|\bsfdc\b/i], ["Pipeline management", /pipeline (generation|management)|quota|closing deals/i],
  ["Enterprise sales", /enterprise sales|strategic accounts|named accounts/i], ["Negotiation", /negotiat/i], ["Partnerships", /partnerships?|channel partners?|alliances/i],
  ["Customer onboarding", /customer onboarding|renewals?|upsell|net revenue retention|\bnrr\b/i],
  // finance, people, legal, ops
  ["FP&A", /fp&a|financial planning/i], ["Accounting", /\bgaap\b|general ledger|month[- ]end close|reconciliation/i], ["Recruiting", /full[- ]cycle recruiting|sourcing candidates|talent acquisition/i],
  ["Compliance", /regulatory|\baml\b|\bkyc\b|\bkyb\b|\bgdpr\b|\bhipaa\b|audit/i], ["Supply chain", /supply chain|logistics|inventory|procurement/i],
  ["Process improvement", /process (improvement|automation|optimization)|lean\b|six sigma|\brpa\b/i],
  // domains
  ["Payments", /payments?|payment (gateway|processing|infrastructure)|card networks?|\bbnpl\b/i], ["Fintech", /fintech|financial services|banking|lending/i],
  ["E-commerce", /e-?commerce|checkout|merchants?/i], ["Healthcare", /healthcare|clinical|\behr\b|patients?/i], ["Developer tools", /developer tools|devtools|\bide\b/i],
  // product craft
  ["Roadmapping", /road ?map/i], ["Product strategy", /product strategy|product vision/i], ["PRDs", /\bprds?\b|product requirements|product spec/i],
  ["User research", /user research|customer (interviews|discovery|research)|usability/i], ["A/B testing", /a\/b test|experimentation|split test|multivariate/i],
  ["Prioritization", /prioriti[sz]/i], ["Go-to-market", /go[- ]to[- ]market|\bgtm\b|product launch/i], ["Pricing", /pricing|packaging|moneti[sz]ation/i],
  ["OKRs", /\bokrs?\b|\bkpis?\b/i], ["Agile", /\bagile\b|\bscrum\b|sprint planning/i], ["Stakeholder management", /stakeholder|cross[- ]functional/i],
  ["0→1", /0 ?(to|→|-) ?1|zero[- ]to[- ]one|new product|greenfield/i], ["Platform", /platform product|developer platform|internal platform/i],
  ["B2B SaaS", /b2b|saas|enterprise (software|customers|product)/i], ["Consumer", /consumer (product|app|experience)|b2c/i], ["Marketplace", /marketplace|two[- ]sided/i],
  // growth
  ["Growth loops", /growth (loop|model|strategy)|viral|referral program/i], ["Activation", /activation|onboarding funnel|time[- ]to[- ]value/i],
  ["Retention", /retention|churn|engagement/i], ["Funnel analysis", /funnel|conversion rate|\bcro\b/i], ["Lifecycle marketing", /lifecycle|crm campaigns|email marketing/i],
  ["PLG", /product[- ]led|\bplg\b|self[- ]serve/i], ["SEO", /\bseo\b/i], ["Paid acquisition", /paid (acquisition|media|social|search)|performance marketing/i],
  // analytics
  ["SQL", /\bsql\b/i], ["Python", /\bpython\b/i], ["Data analysis", /data analysis|analytics|data[- ]driven|quantitative/i], ["Amplitude", /amplitude|mixpanel|heap\b/i],
  ["Tableau", /tableau|looker|power ?bi|mode analytics/i], ["Statistics", /statistic|causal inference|regression/i], ["Financial modeling", /financial model|unit economics|p&l|business case/i],
  // AI
  ["LLMs", /\bllms?\b|large language model|foundation model|gpt|claude/i], ["Generative AI", /gen(erative)? ?ai/i], ["Machine learning", /machine learning|\bml\b/i],
  ["AI agents", /\bagents?\b|agentic/i], ["Evals", /\bevals?\b|model evaluation|benchmark/i], ["RAG", /\brag\b|retrieval[- ]augmented|vector (search|database)/i],
  ["Prompt engineering", /prompt (engineering|design)/i], ["Fine-tuning", /fine[- ]tun/i], ["AI safety", /ai safety|responsible ai|trust (and|&) safety/i],
  ["MLOps", /mlops|model deployment|inference/i],
  // technical
  ["APIs", /\bapis?\b|\bsdk\b|developer experience/i], ["System design", /system design|architecture|distributed systems/i], ["Cloud", /\baws\b|\bgcp\b|azure|cloud infrastructure/i],
  ["Data infrastructure", /data (platform|pipeline|infrastructure|warehouse)|\betl\b|snowflake|databricks/i], ["Security", /security|compliance|soc ?2|privacy/i],
  ["Integrations", /integrations?|partner ecosystem/i], ["Kubernetes", /kubernetes|docker|containers/i], ["JavaScript", /javascript|typescript|react\b/i],
  // program / delivery
  ["Program management", /program management|program plan|delivery/i], ["Risk management", /risk (management|mitigation)|dependency management/i],
  ["Release management", /release (management|planning)|launch readiness/i], ["Jira", /\bjira\b|asana|linear\b/i],
  // customer-facing technical
  ["Solution design", /solution (design|architecture)|technical (discovery|scoping)/i], ["Customer deployment", /deploy(ment|ing)? (with|for|at) customers|implementation|onboarding customers/i],
  ["Pre-sales", /pre[- ]sales|proof of concept|\bpocs?\b|technical sales/i], ["Enterprise customers", /enterprise customers|fortune 500|c[- ]level|executive (stakeholders|presence)/i],
  // credentials
  ["MBA", /\bmba\b/i], ["CS degree", /computer science|\bcs degree|technical degree|engineering degree|stem degree/i],
];

export function termsIn(text: string): string[] {
  return LEXICON.filter(([, re]) => re.test(text)).map(([name]) => name);
}
