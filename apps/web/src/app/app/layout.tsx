import { logout, resendVerification } from "@/app/actions";
import { hosted } from "@/lib/security";
import { NavLink } from "@/components/client";
import { Logo } from "@/components/ui";
import { requireUser } from "@/lib/auth";
import { redirect } from "next/navigation";

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const user = await requireUser();
  if (!user.onboarded) redirect("/onboarding");
  return (
    <div className="min-h-screen">
      <header className="sticky top-0 z-20 border-b border-line bg-paper/90 backdrop-blur">
        <div className="mx-auto flex max-w-6xl items-center gap-6 px-5 py-3">
          <Logo href="/app/jobs" />
          <nav className="flex flex-1 items-center gap-1 overflow-x-auto">
            <NavLink href="/app/jobs">Roles</NavLink>
            <NavLink href="/app/autopilot">Autopilot</NavLink>
            <NavLink href="/app/tracker">Tracker</NavLink>
            <NavLink href="/app/answers">Answers</NavLink>
            <NavLink href="/app/history">History</NavLink>
            <NavLink href="/app/insights">Insights</NavLink>
            <NavLink href="/app/profile">Profile</NavLink>
            <NavLink href="/app/extension">Extension</NavLink>
            <NavLink href="/app/connect">Connect</NavLink>
            <NavLink href="/app/billing">Plan</NavLink>
          </nav>
          <form action={logout} className="hidden items-center gap-3 sm:flex">
            <span className="text-sm text-mute">{user.name || user.email}</span>
            <button className="btn btn-ghost btn-sm">Sign out</button>
          </form>
        </div>
      </header>
      {hosted() && !user.emailVerifiedAt ? (
        <form action={resendVerification} className="border-b border-line bg-amber-soft">
          <p className="mx-auto max-w-6xl px-5 py-2 text-sm" data-testid="verify-banner">
            Confirm your email ({user.email}) with the link we sent: Autopilot runs once it is confirmed. <button className="underline">Send it again</button>
          </p>
        </form>
      ) : null}
      <main className="mx-auto max-w-6xl px-5 py-8">{children}</main>
    </div>
  );
}
