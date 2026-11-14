import { redirect } from "next/navigation";
import { Onboarding } from "@/components/onboarding";
import { Logo } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { FAMILIES } from "@/lib/jobs/roles";

export const metadata = { title: "Set up" };

export default async function Page() {
  const user = await requireUser();
  if (user.onboarded) redirect("/app/jobs");
  return (
    <main className="mx-auto max-w-3xl px-5 py-10">
      <Logo />
      <h1 className="display mt-8 text-4xl sm:text-5xl">Set up your profile</h1>
      <div className="mt-8">
        <Onboarding initial={user.profile} picked={user.families} families={FAMILIES.map((f) => ({ id: f.id, label: f.label, blurb: f.blurb }))} />
      </div>
    </main>
  );
}
