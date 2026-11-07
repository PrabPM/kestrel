import { JSDOM } from "jsdom";
import { afterEach, describe, expect, it } from "vitest";
import { setWait, settle, sleep, waitFor } from "../src/engine/dom";

/**
 * In a tab Chrome has put in the background, page timers fire at most once a second (once a minute after five
 * minutes), so the content script keeps time through the service worker instead (content/index.ts). That only
 * works if every wait in the engine goes through the swappable wait: these tests swap in a counting one.
 */
const plain = (ms: number) => new Promise<void>((r) => setTimeout(r, ms));
afterEach(() => setWait(plain));

describe("the engine's waits", () => {
  it("sleep, waitFor and settle all wait through the swapped-in timer", async () => {
    const asked: number[] = [];
    setWait((ms) => { asked.push(ms); return plain(Math.min(ms, 5)); });

    await sleep(120);
    expect(asked).toEqual([120]);

    let n = 0;
    expect(await waitFor(() => ++n >= 3 && "ok", 1000, 50)).toBe("ok");
    expect(asked.slice(1)).toEqual([50, 50]);

    const doc = new JSDOM("<body><p>x</p></body>").window.document;
    const before = asked.length;
    await settle(doc, 40, 400);
    expect(asked.length).toBeGreaterThan(before);
  });

  it("settle waits for the page to go quiet, and no longer than its limit", async () => {
    const doc = new JSDOM("<body><p>x</p></body>").window.document;
    let changes = 0;
    const busy = setInterval(() => { if (changes++ < 6) doc.body.append(doc.createElement("span")); }, 20);
    const t0 = Date.now();
    await settle(doc, 80, 2000);
    clearInterval(busy);
    expect(Date.now() - t0).toBeGreaterThanOrEqual(150); // six changes 20 ms apart, then 80 ms of quiet
    expect(Date.now() - t0).toBeLessThan(1500);

    const noisy = setInterval(() => doc.body.append(doc.createElement("i")), 10);
    const t1 = Date.now();
    await settle(doc, 200, 300);
    clearInterval(noisy);
    expect(Date.now() - t1).toBeLessThan(700);
  });
});
