import { PORT, check, eq, failed, launch, startApi } from "./harness";

/**
 * Autopilot on Kestrel's own Autopilot page (owner, 8 Nov 2026: "why can't we fill everything as a queue like
 * Jobright's agent, in a window on the same page, why the need for new tabs?", then "can we deploy multiple agents
 * to speed up the process"). Started from the page with `here`, up to three applications open side by side in the
 * page's frames and are worked there at once; as each finishes the next takes its place. No tab is opened, except
 * for a site that keeps the candidate signed in (Workday), which gets one of its own, one such at a time. The
 * practice form here says "never inside another page" (X-Frame-Options: DENY, frame-ancestors 'none'), as many real
 * sites do, so it can only load because the extension lets it, in that one tab.
 */
const { server, recorded } = startApi();
const context = await launch();
type Status = { running: boolean; frames: string[]; tabs: string[]; away: boolean; note: string };
const statusOf = (p: import("playwright").Page) => p.evaluate(() => (window as unknown as { __status: Status[] }).__status);
try {
  const form = (q: string) => `http://localhost:${PORT}/practice/workday.html?xfo=1&${q}`;
  for (const id of ["a", "b", "c", "d"]) recorded.queue.push({ id: `run-${id}`, url: form(`${id}=1`), title: `Product Manager ${id.toUpperCase()}` });

  console.log("\n1. Started on the Autopilot page: three applications at once in its frames, the fourth when one is done");
  const app = await context.newPage();
  await app.goto(`http://localhost:${PORT}/app/autopilot`);
  await app.waitForTimeout(800);
  const before = context.pages().length;
  let opened = 0;
  context.on("page", () => { opened++; });
  await app.evaluate(() => window.postMessage({ source: "kestrel-app", type: "autopilot", action: "start", here: true }, location.origin));
  const t0 = Date.now();
  let sawA = false;
  while (recorded.results.length < 4 && Date.now() - t0 < 300_000) {
    await app.waitForTimeout(500);
    if (!sawA) sawA = app.frames().some((f) => f.url().includes("a=1") && f !== app.mainFrame());
  }
  const took = Math.round((Date.now() - t0) / 1000);
  if (process.env.VERBOSE) console.log(`  ${took}s · results: ${JSON.stringify(recorded.results)} · status: ${JSON.stringify((await statusOf(app)).slice(-4))}`);
  eq("no tab was opened", [opened, context.pages().length], [0, before]);
  check("the applications showed in the page's frames, despite their never-in-a-frame headers", sawA);
  eq("three were on the page at once, never more", await app.evaluate(() => (window as unknown as { __most: number }).__most), 3);
  const ids = recorded.results.map((r) => r.id).sort();
  eq("all four were worked", ids, ["run-a", "run-b", "run-c", "run-d"]);
  check("each stopped at the non-compete question, which is the candidate's", recorded.results.every((r) => r.stop === "blockers" && /non-compete/i.test(r.reason)), JSON.stringify(recorded.results));
  check("the fourth came after one of the first three had finished", recorded.results.findIndex((r) => r.id === "run-d") >= 1, JSON.stringify(recorded.results.map((r) => r.id)));
  const shown = await app.evaluate(() => (window as unknown as { __frames: string[] }).__frames);
  eq("the page was told to show each, once", [...shown].sort(), ["run-a", "run-b", "run-c", "run-d"]);
  console.log(`  (four applications in ${took}s)`);

  console.log("\n2. When the queue is done, Autopilot stops and the frames are emptied");
  await app.waitForFunction(() => { const s = (window as unknown as { __status: Array<{ running: boolean }> }).__status; return s.length > 0 && !s[s.length - 1].running; }, null, { timeout: 30_000 }).catch(() => {});
  const last = (await statusOf(app)).at(-1)!;
  check("stopped, with nothing left in a frame", !last.running && !last.frames.length && (await app.locator("iframe").count()) === 0, JSON.stringify(last));

  console.log("\n3. Outside Kestrel's page the site's own headers still hold");
  const other = await context.newPage();
  await other.goto(`http://localhost:${PORT}/`);
  await other.evaluate((u) => { const i = document.createElement("iframe"); i.src = u; i.id = "x"; document.body.appendChild(i); }, form("x=1"));
  await other.waitForTimeout(2500);
  check("an ordinary page cannot show it in a frame", !other.frames().some((f) => f.url().includes("x=1") && f !== other.mainFrame()), other.frames().map((f) => f.url()).join(" | "));
  await other.close();
  await app.close();

  console.log("\n4. Workday postings get tabs of their own, several at once, beside the frames");
  // (This browser cannot stand in for a Workday host in a tab the extension opens before the test can route it, so
  // that tab never loads: what matters here is that it neither takes a frame nor holds up the rest.)
  recorded.results.length = 0;
  recorded.asked.length = 0;
  const wd = (n: number) => `https://acme.wd5.myworkdayjobs.com/en-US/Careers/job/San-Francisco/Senior-Product-Manager_JR10${n}/apply/applyManually`;
  recorded.queue.push(
    { id: "wd-1", url: wd(1), title: "Senior Product Manager, Workday-hosted" },
    { id: "p-1", url: form("p1=1"), title: "Product Manager, Payments" },
    { id: "wd-2", url: wd(2), title: "Product Manager, Workday-hosted too" },
    { id: "p-2", url: form("p2=1"), title: "Product Manager, Growth" },
  );
  const app2 = await context.newPage();
  await app2.goto(`http://localhost:${PORT}/app/autopilot`);
  await app2.waitForTimeout(800);
  const tab = context.waitForEvent("page", { predicate: (p) => p.url().includes("myworkdayjobs"), timeout: 30_000 }).catch(() => null);
  await app2.evaluate(() => window.postMessage({ source: "kestrel-app", type: "autopilot", action: "start", here: true }, location.origin));
  const wdTab = await tab;
  check("the Workday posting opened in a tab of its own", !!wdTab);
  for (const t1 = Date.now(); recorded.results.filter((r) => r.id.startsWith("p-")).length < 2 && Date.now() - t1 < 200_000; ) await app2.waitForTimeout(500);
  const st = await statusOf(app2);
  check("the page listed it as in a tab, never in a frame", st.some((x) => x.tabs.includes("wd-1")) && !st.some((x) => x.frames.includes("wd-1")), JSON.stringify(st.slice(0, 4)));
  const pDone = recorded.results.filter((r) => r.id.startsWith("p-")).map((r) => r.id).sort();
  eq("both other postings were worked in frames meanwhile", pDone, ["p-1", "p-2"]);
  check("…while the Workday one was still under way", !recorded.results.some((r) => r.id === "wd-1") || recorded.results.findIndex((r) => r.id === "wd-1") > recorded.results.findIndex((r) => r.id === "p-1"), JSON.stringify(recorded.results.map((r) => r.id)));
  // Workday tenants run side by side (up to three), each in a tab of its own (owner, 8 Nov 2026).
  check("the second Workday posting got a tab of its own beside the first", st.some((x) => x.tabs.includes("wd-1") && x.tabs.includes("wd-2")) && !st.some((x) => x.frames.includes("wd-2")), JSON.stringify(st.slice(0, 6)));
  await app2.evaluate(() => window.postMessage({ source: "kestrel-app", type: "autopilot", action: "stop" }, location.origin));
  await app2.waitForTimeout(1500);
  check("Stop put what was under way back in the queue", recorded.requeued.includes("wd-1") || recorded.requeued.includes("wd-2"), JSON.stringify(recorded.requeued));
  await wdTab?.close().catch(() => {});
  await app2.close();
} finally {
  await context.close();
  server.close();
}
console.log(failed() ? `\n${failed()} check(s) failed` : "\nAll checks passed");
process.exit(failed() ? 1 : 0);
