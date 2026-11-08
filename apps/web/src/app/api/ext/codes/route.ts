import { ext } from "@/lib/ext";
import { codeInbox, codesLive } from "@/lib/codes";

/**
 * Kestrel's code inbox for the extension (lib/codes.ts): forwarded mail, codes pushed through the API and, in mock mode,
 * the stand-in's code for a site of this machine. `live`: a code may still come here, so a code step is worth waiting on.
 */
export const GET = ext(async (user, req) => {
  const url = new URL(req.url);
  const since = Number(url.searchParams.get("since")) || Date.now() - 15 * 60_000;
  const host = url.searchParams.get("host") ?? undefined;
  return { live: await codesLive(user.id), messages: await codeInbox(user.id, since, host) };
});
