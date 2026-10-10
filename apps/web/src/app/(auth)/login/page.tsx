import { redirect } from "next/navigation";
import { login } from "@/app/actions";
import { AuthForm } from "@/components/auth-form";
import { Logo } from "@/components/ui";
import { currentUser } from "@/lib/auth";

export const metadata = { title: "Sign in" };

export default async function Page() {
  if (await currentUser()) redirect("/app/jobs");
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-8 px-4 py-12">
      <Logo />
      <AuthForm mode="login" action={login} />
    </main>
  );
}
