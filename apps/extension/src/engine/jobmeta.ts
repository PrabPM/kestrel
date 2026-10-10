import { text } from "./dom";
import type { AtsInfo } from "./ats";

export interface JobMeta {
  title: string;
  company: string;
  location: string;
  /** Plain-text description, capped; used as context for AI drafts. */
  description: string;
  url: string;
}

const titleCase = (s: string) => s.replace(/[-_]+/g, " ").replace(/\b\w/g, (c) => c.toUpperCase()).trim();

function jsonLd(doc: Document): Partial<JobMeta> {
  for (const s of Array.from(doc.querySelectorAll("script[type='application/ld+json']"))) {
    try {
      const data = JSON.parse(s.textContent || "null");
      const nodes = Array.isArray(data) ? data : data?.["@graph"] ?? [data];
      const job = nodes.find((n: { "@type"?: string | string[] }) => n && [n["@type"]].flat().includes("JobPosting"));
      if (!job) continue;
      const loc = [job.jobLocation].flat()[0]?.address;
      const tmp = doc.createElement("div");
      tmp.innerHTML = String(job.description || "");
      return {
        title: job.title,
        company: job.hiringOrganization?.name,
        location: loc ? [loc.addressLocality, loc.addressRegion, loc.addressCountry?.name ?? loc.addressCountry].filter((x) => typeof x === "string" && x).join(", ") : undefined,
        description: (tmp.textContent || "").replace(/\s+/g, " ").trim(),
      };
    } catch { /* malformed JSON-LD is common */ }
  }
  return {};
}

function fromTitle(doc: Document): { title?: string; company?: string } {
  const t = (doc.title || "").trim();
  let m = /^Job Application for (.+?) at (.+)$/i.exec(t); // Greenhouse
  if (m) return { title: m[1], company: m[2] };
  m = /^(.+?)\s+@\s+(.+)$/.exec(t); // Ashby
  if (m) return { title: m[1], company: m[2] };
  m = /^(.+?)\s+-\s+(.+)$/.exec(t); // Lever: "Company - Title"
  if (m && doc.location?.hostname.includes("lever.co")) return { company: m[1], title: m[2] };
  m = /^(.+?)\s+(?:\||–|-|at)\s+(.+)$/.exec(t);
  if (m) return { title: m[1], company: m[2].replace(/\s*(careers|jobs)\s*$/i, "") };
  return { title: t };
}

export function extractJobMeta(doc: Document, ats: AtsInfo): JobMeta {
  const loc = doc.location;
  const ld = jsonLd(doc);
  const fromT = fromTitle(doc);
  const first = (...sels: string[]) => { for (const s of sels) { const t = text(doc.querySelector(s)); if (t) return t; } return ""; };
  const seg = (loc?.pathname || "").split("/").filter(Boolean);

  let title = "";
  let company = "";
  let where = "";
  switch (ats.id) {
    case "workday":
      title = first("[data-automation-id='jobPostingHeader']", "[data-automation-id='jobTitleHeading']", "h2[data-automation-id]", "h1");
      // Tenant name is the first label of *.myworkdayjobs.com; on any other host fall back to the page title.
      company = /myworkday/.test(loc?.hostname || "") ? titleCase((loc?.hostname || "").split(".")[0]) : "";
      where = first("[data-automation-id='locations'] dd", "[data-automation-id='locations']");
      break;
    case "greenhouse":
      title = first(".job__title h1", "h1.app-title", "h1");
      company = first(".company-name", "[class*='company-name']").replace(/^at\s+/i, "") || (loc?.hostname.startsWith("job-boards") || loc?.hostname.startsWith("boards") ? titleCase(seg[0] === "embed" ? new URLSearchParams(loc.search).get("for") || "" : seg[0] || "") : "");
      where = first(".job__location", ".location");
      break;
    case "lever":
      title = first(".posting-headline h2", "h2");
      company = titleCase(seg[0] || "");
      where = first(".posting-categories .location", ".sort-by-time.posting-category");
      break;
    case "ashby":
      title = first("h1[class*='title']", "h1");
      company = titleCase(seg[0] || "");
      break;
    case "workable":
      title = first("[data-ui='job-title']", "h1");
      company = titleCase(seg[0] && seg[0] !== "j" ? seg[0] : "");
      break;
    case "smartrecruiters":
      title = first("h1.job-title", "[data-test='topbar-job-title']", "h1");
      company = titleCase(seg[0] === "oneclick-ui" ? seg[2] || "" : seg[0] || "");
      break;
    case "rippling":
      // "Application: Senior Product Manager" heads the form; the board slug is the employer ("acme-open-positions").
      title = first("form h4", "h1", "h2").replace(/^Application:\s*/i, "") || (doc.title || "").replace(/^Apply\s*-\s*/i, "").trim();
      company = titleCase((seg[0] && /^[a-z]{2}(-[A-Z]{2})?$/.test(seg[0]) ? seg[1] : seg[0]) || "").replace(/\s+(Open Positions|Careers|Jobs)$/i, "");
      break;
    case "bamboohr":
      title = doc.querySelector("meta[property='og:title']")?.getAttribute("content") || first("h1", "h2");
      company = titleCase((loc?.hostname || "").split(".")[0]);
      break;
    case "dayforce":
      title = first("[test-id='job-detail-title']", "h1");
      company = titleCase(seg[1] || "");
      where = first("[test-id='job-detail-location-name']");
      break;
    case "jobvite":
      title = first(".jv-header", "h2.jv-header", "h2");
      company = titleCase(seg[0] || "");
      break;
    case "successfactors":
      // "Career Opportunities: Tooling Service Apprentice (46216)"
      title = first("h1").replace(/^Career Opportunities:\s*/i, "").replace(/\s*\(\d+\)\s*$/, "");
      company = titleCase(new URLSearchParams(loc?.search || "").get("company") || "");
      break;
    default:
      title = first("h1");
  }

  const desc = ld.description || first("[data-automation-id='jobPostingDescription']", "#content .job__description", ".section-wrapper.page-full-width", "[class*='job-description' i]", "main", "article");
  return {
    title: (title || ld.title || fromT.title || "").slice(0, 200),
    company: (ld.company || company || fromT.company || first("meta[property='og:site_name']") || doc.querySelector("meta[property='og:site_name']")?.getAttribute("content") || "").slice(0, 120),
    location: (where || ld.location || "").slice(0, 120),
    description: desc.slice(0, 8000),
    url: loc?.href || "",
  };
}
