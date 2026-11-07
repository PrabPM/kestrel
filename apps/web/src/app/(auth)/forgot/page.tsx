import { forgotPassword } from "@/app/actions";
import { SimpleForm } from "@/components/simple-form";
import { Logo } from "@/components/ui";

export const metadata = { title: "Reset your password" };

export default function Page() {
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-8 px-4 py-12">
      <Logo />
      <SimpleForm action={forgotPassword} title="Reset your password" intro="We will email you a link to choose a new one." button="Send the link" fields={[{ name: "email", label: "Email", type: "email", autoComplete: "email" }]} />
    </main>
  );
}
