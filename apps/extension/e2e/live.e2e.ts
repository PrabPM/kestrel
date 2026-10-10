import { autofill, launch, readPanel, startApi } from "./harness";

/**
 * Smoke test against live application pages, with a fictional profile.
 *
 * SAFETY: every non-GET request is aborted at the network layer, so nothing typed
 * here can reach an employer — no submission, no upload, no autosave. The script
 * never clicks a page button; it only opens the page and runs autofill.
 *
 *   npx tsx e2e/live.e2e.ts [name=url ...]
 */
const DEFAULTS: Record<string, string> = {
  greenhouse: "https://job-boards.greenhouse.io/discord/jobs/8806482002",
  lever: "https://jobs.lever.co/palantir/6ed76ce8-4156-4b60-b120-403538bd66cd/apply",
  ashby: "https://jobs.ashbyhq.com/linear/d3bc1ced-3ce4-4086-a050-555055dbb1ff/application",
  workable: "https://apply.workable.com/huggingface/j/81B46579FE/apply/",
};
const targets = process.argv.slice(2).length
  ? Object.fromEntries(process.argv.slice(2).map((a) => a.split(/=(.*)/s).slice(0, 2) as [string, string]))
  : DEFAULTS;

const { server } = startApi();
const context = await launch();
await context.route("**/*", (route) => {
  const req = route.request();
  const local = req.url().startsWith("http://localhost:") || req.url().startsWith("chrome-extension:");
  // Ashby renders its form from read-only GraphQL queries sent as POST; allow exactly those.
  const readQuery = /jobs\.ashbyhq\.com\/api\/non-user-graphql\?op=(ApiJobPosting|ApiJobBoardWithTeams|ApiOrganizationFromHostedJobsPageName)$/.test(req.url());
  return req.method() === "GET" || local || readQuery ? route.continue() : route.abort("blockedbyclient");
});

for (const [name, url] of Object.entries(targets)) {
  const page = await context.newPage();
  try {
    await page.goto(url, { waitUntil: "domcontentloaded", timeout: 45_000 });
    const t0 = Date.now();
    await autofill(page);
    const items = await readPanel(page);
    const by = (s: string) => items.filter((i) => i.status === s);
    const ok = by("filled").length + by("kept").length;
    console.log(`\n=== ${name}: ${ok}/${items.length} filled · ${by("needs_you").length} need you · ${by("suggested").length + by("unanswered").length} to review · ${by("failed").length} failed · ${((Date.now() - t0) / 1000).toFixed(1)}s`);
    for (const i of items) {
      if (process.env.VERBOSE || i.status === "failed" || i.status === "unanswered" || i.status === "suggested") console.log(`  ${i.status.padEnd(10)} ${i.label.slice(0, 62).padEnd(62)} ${i.detail.slice(0, 70)}`);
    }
  } catch (e) {
    const hostAlive = await page.evaluate(() => !!document.querySelector("[data-kestrel-ui]")).catch(() => false);
    const body = await page.locator(".body").innerText({ timeout: 2000 }).catch(() => "(no panel body)");
    console.log(`\n=== ${name}: ERROR ${(e as Error).message.split("\n")[0]} · panel host attached: ${hostAlive}\n  panel says: ${body.replace(/\s+/g, " ").slice(0, 300)}`);
  } finally {
    await page.close();
  }
}
await context.close();
server.close();
