import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { CRAWL_PATTERNS, boardFromUrl, boardKey, boardsFromUrls, crawlQuery, crawlUrls, urlsIn } from "@/lib/jobs/boards";
import { BOARDS, type Source } from "@/lib/jobs/sources";

const fixture = JSON.parse(readFileSync(new URL("./fixtures/posting-urls.json", import.meta.url), "utf8")) as { onPlatforms: string[]; elsewhere: string[] };

describe("which employer board an address belongs to", () => {
  it("reads each platform's addresses into the board string its fetcher takes", () => {
    const cases: Array<[string, Source, string]> = [
      ["https://nvidia.wd5.myworkdayjobs.com/NVIDIAExternalCareerSite/job/US-CA-Santa-Clara/Deep-Learning_JR2019178", "workday", "nvidia.wd5/NVIDIAExternalCareerSite"],
      ["https://generalmotors.wd5.myworkdayjobs.com/en-CA/Careers_GM/job/Sunnyvale/Intern_JR-202622410", "workday", "generalmotors.wd5/Careers_GM"],
      ["https://wd1.myworkdaysite.com/en-US/recruiting/kiewit/External/job/Omaha/Engineer_R123", "workday", "kiewit.wd1/External"],
      ["https://egug.fa.us2.oraclecloud.com/hcmUI/CandidateExperience/en/sites/CX_1/job/26011918", "oracle", "egug.fa.us2.oraclecloud.com/CX_1"],
      ["https://fa-exvu-saasfaprod1.fa.ocs.oraclecloud.com:443/hcmUI/CandidateExperience/en/sites/CX/requisitions", "oracle", "fa-exvu-saasfaprod1.fa.ocs.oraclecloud.com/CX"],
      ["https://careers-peraton.icims.com/jobs/158422/software-engineer/job?hub=7", "icims", "careers-peraton"],
      ["https://job-boards.greenhouse.io/stripe/jobs/7208403", "greenhouse", "stripe"],
      ["https://boards.greenhouse.io/embed/job_app?for=figma&token=5502346004", "greenhouse", "figma"],
      ["https://boards-api.greenhouse.io/v1/boards/anthropic/jobs?content=true", "greenhouse", "anthropic"],
      ["https://jobs.lever.co/palantir/0e3f0f6a-6c9f-4b5f-9f43-9a0c2b2c7e11/apply", "lever", "palantir"],
      ["https://jobs.ashbyhq.com/openai/1b2c3d4e?utm_source=x", "ashby", "openai"],
      ["https://jobs.smartrecruiters.com/ServiceNow/744000012345678-product-manager", "smartrecruiters", "ServiceNow"],
      ["https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?cid=89da4960-4d45-4b46-b7aa-5959c5f71827&jobId=9201", "adp", "89da4960-4d45-4b46-b7aa-5959c5f71827"],
      ["https://recruiting2.ultipro.com/ALL1037ALNC/JobBoard/281665a5-6db2-4e7a-8885-7900fe799f07/OpportunityDetail?opportunityId=1", "ukg", "2:ALL1037ALNC/281665a5-6db2-4e7a-8885-7900fe799f07"],
      ["https://recruiting.ultipro.com/HOL1002HPHM/JobBoard/be27b89b-3cb9-491f-a1b0-42f8b077a9dd/", "ukg", "HOL1002HPHM/be27b89b-3cb9-491f-a1b0-42f8b077a9dd"],
      ["https://career5.successfactors.eu/career?company=Atos&career_job_req_id=123", "successfactors", "career5.successfactors.eu/Atos"],
      ["https://apply.workable.com/huggingface/j/ABC123/", "workable", "huggingface"],
      ["https://ats.rippling.com/theguarantors-open-positions/jobs/abc", "rippling", "theguarantors-open-positions"],
      ["https://neighbor.bamboohr.com/careers/123", "bamboohr", "neighbor"],
      ["https://activeminds.applytojob.com/apply/xyz/Analyst", "jazzhr", "activeminds"],
      ["https://jobs.jobvite.com/planetfitness/job/oXyz", "jobvite", "planetfitness"],
      ["https://sourcefit.breezy.hr/p/abc-designer", "breezy", "sourcefit"],
      ["https://timedoctor.recruitee.com/o/engineer", "recruitee", "timedoctor"],
      ["https://career.teamtailor.com/jobs/123-pm", "teamtailor", "career"],
      ["https://clark.jobs.personio.de/job/1", "personio", "clark"],
      ["https://acme.jobs.personio.com/job/1", "personio", "acme.com"],
    ];
    for (const [url, source, board] of cases) expect(boardFromUrl(url), url).toEqual({ source, board });
  });

  it("never mistakes a system's own pages, or anywhere else, for an employer", () => {
    for (const url of [
      "https://www.myworkday.com/", "https://www.icims.com/products", "https://login.icims.com/", "https://api.lever.co/v0/postings/x",
      "https://jobs.lever.co/", "https://boards.greenhouse.io/", "https://www.greenhouse.io/blog", "https://careers.google.com/jobs/1",
      "https://www.linkedin.com/jobs/view/1", "https://oraclecloud.com/", "https://emxx.fa.us2.oraclecloud.com/fscmUI/faces/Home",
      "https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?cid=not-a-cid", "not a url", "ftp://jobs.lever.co/x",
    ]) expect(boardFromUrl(url), url).toBeNull();
    for (const url of fixture.elsewhere) expect(boardFromUrl(url), url).toBeNull();
  });

  it("reads real posting links from a public list: every one on a platform names a board", () => {
    const unread = fixture.onPlatforms.filter((u) => !boardFromUrl(u));
    expect(unread).toEqual([]);
    expect(new Set(boardsFromUrls(fixture.onPlatforms).map((b) => b.source)).size).toBeGreaterThanOrEqual(12);
  });

  it("agrees with the starting list: each board's own posting address reads back as that board", () => {
    const sample: Partial<Record<Source, (b: string) => string>> = {
      greenhouse: (b) => `https://job-boards.greenhouse.io/${b}/jobs/1`,
      lever: (b) => `https://jobs.lever.co/${b}/abc`,
      ashby: (b) => `https://jobs.ashbyhq.com/${b}/abc`,
      workday: (b) => { const [host, site] = b.split("/"); return `https://${host}.myworkdayjobs.com/en-US/${site}/job/X/Y_1`; },
      oracle: (b) => { const [host, site] = b.split("/"); return `https://${host}/hcmUI/CandidateExperience/en/sites/${site}/job/1`; },
      icims: (b) => `https://${b}.icims.com/jobs/1/x/job`,
      smartrecruiters: (b) => `https://jobs.smartrecruiters.com/${b}/1`,
      adp: (b) => `https://workforcenow.adp.com/mascsr/default/mdf/recruitment/recruitment.html?cid=${b}&jobId=1`,
      ukg: (b) => { const two = b.startsWith("2:"); const [t, guid] = b.replace(/^2:/, "").split("/"); return `https://recruiting${two ? "2" : ""}.ultipro.com/${t}/JobBoard/${guid}/OpportunityDetail?opportunityId=1`; },
      successfactors: (b) => { const [host, co] = b.split("/"); return `https://${host}/career?company=${co}&career_job_req_id=1`; },
    };
    for (const [source, make] of Object.entries(sample) as Array<[Source, (b: string) => string]>) {
      for (const board of BOARDS[source]) {
        const back = boardFromUrl(make(board));
        expect(back && boardKey(back), `${source} ${board}`).toBe(boardKey({ source, board }));
      }
    }
  });

  it("finds addresses in text and JSON, and the same board once however it is spelled", () => {
    expect(urlsIn('{"url":"https://jobs.lever.co/acme/1"}, see https://jobs.lever.co/ACME/2.')).toEqual(["https://jobs.lever.co/acme/1", "https://jobs.lever.co/ACME/2"]);
    expect(boardsFromUrls(["https://jobs.lever.co/acme/1", "https://jobs.lever.co/ACME/2"])).toHaveLength(1);
  });
});

describe("the Common Crawl index", () => {
  it("asks for every capture on each system's hosts, a page at a time", () => {
    const q = new URL(crawlQuery("CC-MAIN-2026-40", { url: "*.oraclecloud.com", filter: "CandidateExperience" }, 3));
    expect(q.origin + q.pathname).toBe("https://index.commoncrawl.org/CC-MAIN-2026-40-index");
    expect(Object.fromEntries(q.searchParams)).toMatchObject({ url: "*.oraclecloud.com", output: "json", fl: "url", collapse: "urlkey", filter: "~url:.*CandidateExperience.*", page: "3" });
    expect(new URL(crawlQuery("C", { url: "jobs.lever.co/*" }, "count")).searchParams.get("showNumPages")).toBe("true");
    expect(new Set(CRAWL_PATTERNS.map((p) => p.source))).toEqual(new Set(Object.keys(BOARDS)));
  });

  it("reads one JSON object per line, skipping a line cut short", () => {
    const body = '{"url": "https://acme.wd1.myworkdayjobs.com/External/job/X/Y_1"}\n{"url": "https://acme.wd1.myworkdayjobs.com/en-US/External"}\n{"url": "https://other.wd5.myw';
    expect(crawlUrls(body)).toHaveLength(2);
    expect(boardsFromUrls(crawlUrls(body))).toEqual([{ source: "workday", board: "acme.wd1/External" }]);
  });
});
