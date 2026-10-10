import { ext } from "@/lib/ext";
import { primaryResume } from "@/lib/queries";

export const GET = ext(async (user) => {
  const r = await primaryResume(user.id);
  return r ? { filename: r.filename, mime: r.mime, base64: r.data } : null;
});
