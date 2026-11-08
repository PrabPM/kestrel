import { sleep } from "./dom";

/**
 * Some systems draw the whole application inside a frame of their own (iCIMS: the employer's careers page around it,
 * the application in "…?in_iframe=1"). Kestrel's script runs in both, and the frame does the work: the email or sign-in
 * step, then the form. The page around it, finding no form of its own, waited a minute and reported the run as "No
 * application form was found on this page" while the frame was still at its email step (FUJIFILM, URBN and H&R Block,
 * 8 Nov 2026: all three postings open, each page's frame showing iCIMS's "Enter Your Information" email box). So a frame
 * at work on the run says so to the page around it, and that page waits until the frame has gone quiet.
 */
export const FRAME_BUSY = "kestrel:ap-frame-busy";

/** From a frame working on the run: tell the page around it, every few seconds while `working()` holds. */
export function sayBusy(win: Window, runId: string, working: () => boolean, every = 5000): void {
  void (async () => {
    while (working()) {
      try { win.parent.postMessage({ type: FRAME_BUSY, run: runId }, "*"); } catch { /* the page around is gone */ }
      await sleep(every);
    }
  })();
}

/** In the page around the frames: when one last said it was at work on this run (0 when none has). */
export function hearBusy(win: Window, runId: string): () => number {
  let at = 0;
  win.addEventListener("message", (e) => {
    const d = e.data as { type?: unknown; run?: unknown } | null;
    if (e.source !== win && !!d && typeof d === "object" && d.type === FRAME_BUSY && d.run === runId) at = Date.now();
  });
  return () => at;
}

/**
 * The page around has no form of its own. Waits `first`, then as long as a frame keeps saying it is at work. "closed"
 * once the run has ended (the frame reported it), "no_form" once the run is still open and no frame has spoken for
 * `quiet`: a frame that never spoke leaves the old answer, after the old wait.
 */
export async function awaitFrames(o: {
  heardAt: () => number;
  stillOpen: () => Promise<boolean>;
  wait?: (ms: number) => Promise<void>;
  now?: () => number;
  first?: number;
  quiet?: number;
  every?: number;
}): Promise<"closed" | "no_form"> {
  const wait = o.wait ?? sleep;
  const now = o.now ?? Date.now;
  const quiet = o.quiet ?? 30_000;
  await wait(o.first ?? 40_000);
  for (;;) {
    if (!(await o.stillOpen())) return "closed";
    if (now() - o.heardAt() >= quiet) return "no_form";
    await wait(o.every ?? 10_000);
  }
}
