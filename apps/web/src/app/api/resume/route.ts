import { NextResponse } from "next/server";
import { eq } from "drizzle-orm";
import { ProfileSchema, type Profile } from "@kestrel/shared";
import { currentUser } from "@/lib/auth";
import { getDb, schema } from "@/lib/db";
import { LlmError, backendFor } from "@/lib/llm";
import { heuristicParse, parseResume } from "@/lib/llm/tasks";
import { classifyTitle } from "@/lib/jobs/roles";
import { MAX_RESUME_BYTES, RESUME_TYPES, resumeText } from "@/lib/resume";

const filled = (v: unknown) => (Array.isArray(v) ? v.length > 0 : v !== "" && v != null);

/** Fill gaps in the profile from the resume; never overwrite what the person already entered. */
function merge(current: Profile, parsed: Partial<Profile>): Profile {
  const basics = { ...current.basics };
  for (const [k, v] of Object.entries(parsed.basics ?? {})) if (!filled(basics[k as keyof typeof basics]) && filled(v)) (basics as Record<string, unknown>)[k] = v;
  return ProfileSchema.parse({
    ...current, basics,
    experience: current.experience.length ? current.experience : parsed.experience ?? [],
    education: current.education.length ? current.education : parsed.education ?? [],
    skills: current.skills.length ? current.skills : parsed.skills ?? [],
    extras: { ...current.extras, yearsExperience: current.extras.yearsExperience ?? parsed.extras?.yearsExperience ?? null },
  });
}

export async function POST(req: Request) {
  const user = await currentUser();
  if (!user) return NextResponse.json({ error: "Sign in first" }, { status: 401 });
  const form = await req.formData();
  const file = form.get("file");
  if (!(file instanceof File)) return NextResponse.json({ error: "Choose a file to upload" }, { status: 400 });
  if (!RESUME_TYPES[file.type]) return NextResponse.json({ error: "Upload a PDF, DOCX or TXT file" }, { status: 415 });
  if (file.size > MAX_RESUME_BYTES) return NextResponse.json({ error: "Resume must be under 5 MB" }, { status: 413 });

  const bytes = new Uint8Array(await file.arrayBuffer());
  let text = "";
  try { text = await resumeText(bytes, file.type); } catch { /* unreadable PDF: keep the file, skip parsing */ }

  let parsed: Partial<Profile> = {};
  let via: "model" | "heuristic" | "none" = "none";
  if (text.trim().length > 80) {
    try { ({ profile: parsed, via } = await parseResume(text, backendFor(user.email))); }
    catch (e) { if (!(e instanceof LlmError)) throw e; parsed = heuristicParse(text); via = "heuristic"; }
  }
  const profile = merge(user.profile, parsed);
  const db = await getDb();
  await db.delete(schema.resumes).where(eq(schema.resumes.userId, user.id));
  await db.insert(schema.resumes).values({ userId: user.id, filename: file.name.slice(0, 160), mime: file.type, size: file.size, data: Buffer.from(bytes).toString("base64") });
  await db.update(schema.users).set({ profile, resumeText: text.slice(0, 60000), name: user.name || `${profile.basics.firstName} ${profile.basics.lastName}`.trim() }).where(eq(schema.users.id, user.id));
  return NextResponse.json({
    ok: true, via, filename: file.name, readable: text.trim().length > 80, profile,
    // A starting point for "what are you looking for": the families of the jobs they have held.
    suggestedFamilies: [...new Set(profile.experience.slice(0, 3).map((e) => classifyTitle(e.title)).filter((f) => f !== "other"))],
    found: { name: `${profile.basics.firstName} ${profile.basics.lastName}`.trim(), roles: profile.experience.length, schools: profile.education.length, skills: profile.skills.length },
  });
}
