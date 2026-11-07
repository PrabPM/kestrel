import Link from "next/link";
import { Logo } from "@/components/ui";

export const metadata = { title: "Terms" };

export default function Terms() {
  return (
    <main className="mx-auto max-w-3xl space-y-5 px-5 py-12 text-[15px] leading-relaxed">
      <Logo />
      <h1 className="display text-4xl">Terms</h1>
      <ol className="list-decimal space-y-3 pl-5">
        <li><b>You apply, Kestrel helps.</b> Applications are sent in your name, from your browser, under the rules you set (Autopilot submits once the form is complete). Check what Kestrel fills. You are responsible for the accuracy of what you submit.</li>
        <li><b>Truthful answers only.</b> Kestrel answers from your own record and leaves questions it cannot ground. Do not ask it to state what is not true.</li>
        <li><b>Employers' sites.</b> Kestrel does not solve CAPTCHAs, does not use LinkedIn or Indeed, and creates accounts on employers' sites only when you allow it. Using an employer's site remains subject to that site's own terms.</li>
        <li><b>No guarantee of outcomes.</b> Fit scores and AI ratings are estimates. Kestrel does not promise interviews or offers.</li>
        <li><b>Plans.</b> Paid plans renew until cancelled, except the week pass, which does not renew. Cancel any time from the Plan page; access lasts until the end of the period paid for.</li>
        <li><b>Fair use.</b> No automated sign-ups, no reselling, no use of Kestrel for anyone but yourself without an agreement with us.</li>
        <li><b>Your data</b> is handled as the <Link className="underline" href="/privacy">privacy page</Link> says. You can delete your account and everything in it at any time.</li>
      </ol>
    </main>
  );
}
