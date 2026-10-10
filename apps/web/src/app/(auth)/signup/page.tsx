import { redirect } from "next/navigation";
import { signup } from "@/app/actions";
import { AuthForm } from "@/components/auth-form";
import { Logo } from "@/components/ui";
import { currentUser } from "@/lib/auth";

export const metadata = { title: "Create account" };

export default async function Page() {
  if (await currentUser()) redirect("/app/jobs");
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-8 px-4 py-12">
      <Logo />
      <AuthForm mode="signup" action={signup} />
    </main>
  );
}
