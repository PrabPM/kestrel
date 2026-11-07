import { resetPassword } from "@/app/actions";
import { SimpleForm } from "@/components/simple-form";
import { Logo } from "@/components/ui";

export const metadata = { title: "Choose a new password" };

export default async function Page({ searchParams }: { searchParams: Promise<{ token?: string }> }) {
  const { token = "" } = await searchParams;
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-8 px-4 py-12">
      <Logo />
      <SimpleForm action={resetPassword} title="Choose a new password" intro="Every other browser signed in to your account is signed out." button="Save and sign in" hidden={{ token }} fields={[{ name: "password", label: "New password", type: "password", autoComplete: "new-password", minLength: 8 }]} />
    </main>
  );
}
