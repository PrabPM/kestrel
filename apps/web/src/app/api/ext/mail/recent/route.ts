import { ext } from "@/lib/ext";
import { inboundSince, inboxFor } from "@/lib/outcomes";

/** Forwarded mail since a moment: the extension finds a verification code or link in it when Gmail is not connected. */
export const GET = ext(async (user, req) => {
  const since = Number(new URL(req.url).searchParams.get("since")) || Date.now() - 15 * 60_000;
  const box = await inboxFor(user.id);
  return {
    forwarding: !!box,
    email: (user.profile.account.email || user.profile.basics.email || user.email).toLowerCase(),
    messages: box ? await inboundSince(user.id, since) : [],
  };
});
