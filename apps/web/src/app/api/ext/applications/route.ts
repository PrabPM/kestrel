import type { LogApplicationRequest } from "@kestrel/shared";
import { logApplication } from "@/lib/applications";
import { ext, HttpError } from "@/lib/ext";

export const POST = ext(async (user, req) => {
  const body = (await req.json()) as LogApplicationRequest;
  if (!body.url || !/^https?:\/\//.test(body.url)) throw new HttpError(400, "A page URL is required");
  const id = await logApplication({
    userId: user.id, url: body.url, title: body.title || "", company: body.company, location: body.location, ats: body.ats,
    status: body.status === "applied" ? "applied" : "saved", via: "extension", stats: body.stats,
  });
  return { id };
});
