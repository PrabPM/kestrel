/** Builds a small, valid, text-based PDF (one page, Helvetica) — enough for a resume fixture. */
export function textPdf(lines: string[]): Buffer {
  const esc = (s: string) => s.replace(/[\\()]/g, (c) => `\\${c}`);
  const content = ["BT", "/F1 10 Tf", "50 760 Td", "13 TL", ...lines.map((l) => `(${esc(l)}) Tj T*`), "ET"].join("\n");
  const objects = [
    "<< /Type /Catalog /Pages 2 0 R >>",
    "<< /Type /Pages /Kids [3 0 R] /Count 1 >>",
    "<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Contents 4 0 R /Resources << /Font << /F1 5 0 R >> >> >>",
    `<< /Length ${Buffer.byteLength(content)} >>\nstream\n${content}\nendstream`,
    "<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
  ];
  let out = "%PDF-1.4\n";
  const offsets: number[] = [];
  objects.forEach((o, i) => { offsets.push(Buffer.byteLength(out)); out += `${i + 1} 0 obj\n${o}\nendobj\n`; });
  const xref = Buffer.byteLength(out);
  out += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n${offsets.map((n) => `${String(n).padStart(10, "0")} 00000 n \n`).join("")}`;
  out += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(out);
}

export const RESUME_LINES = [
  "Maya Raman",
  "San Francisco, CA | maya.raman@example.com | (415) 555-0134 | linkedin.com/in/maya-raman-example",
  "",
  "EXPERIENCE",
  "Senior Product Manager | Northwind Labs | Mar 2022 - Present",
  "- Led the 0 to 1 launch of an LLM evaluation product adopted by 140 enterprise teams",
  "- Grew weekly active workspaces 3.2x in 12 months through onboarding experiments and A/B testing",
  "Product Manager | Contoso Cloud | Jul 2019 - Feb 2022",
  "- Owned the usage-based billing and pricing roadmap across 4 engineering teams",
  "- Cut time-to-first-invoice from 9 days to 2 by redesigning the API onboarding funnel",
  "",
  "EDUCATION",
  "Stanford University, MBA, 2017 - 2019",
  "University of Illinois Urbana-Champaign, M.S. in Computer Science, 2014 - 2016",
  "",
  "SKILLS",
  "Product strategy, SQL, A/B testing, Roadmapping, LLM evaluation, Python, Pricing, User research",
];
