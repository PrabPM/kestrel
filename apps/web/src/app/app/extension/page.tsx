import Link from "next/link";
import { ConnectExtension, JobSitePassword } from "@/components/client";
import { requireUser } from "@/lib/auth";

export const metadata = { title: "Extension" };

export default async function ExtensionPage() {
  await requireUser();
  return (
    <div className="max-w-3xl space-y-6">
      <div>
        <h1 className="display text-4xl">Browser extension</h1>
        <p className="mt-2 text-mute">The extension is what fills applications. It reads your profile from here, works inside your own browser session, and reports back to your tracker.</p>
      </div>

      <section className="card p-6">
        <h2 className="font-display text-2xl">1. Install</h2>
        <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-sm">
          <li>In a terminal at the project root, run <code className="rounded bg-sand px-1.5 py-0.5">npm run build:ext</code>.</li>
          <li>Open <code className="rounded bg-sand px-1.5 py-0.5">chrome://extensions</code> and turn on <span className="font-semibold">Developer mode</span>.</li>
          <li>Choose <span className="font-semibold">Load unpacked</span> and select the <code className="rounded bg-sand px-1.5 py-0.5">apps/extension/dist</code> folder.</li>
          <li>Reload this page.</li>
        </ol>
        <p className="mt-3 text-xs text-mute">Once it is published to the Chrome Web Store this becomes a single “Add to Chrome” button.</p>
      </section>

      <section className="card p-6">
        <h2 className="font-display text-2xl">2. Connect</h2>
        <p className="mt-1 text-sm text-mute">Hands this browser a key to your Kestrel account. Connecting again replaces the old key.</p>
        <div className="mt-4"><ConnectExtension /></div>
      </section>

      <section className="card p-6">
        <h2 className="font-display text-2xl">3. Accounts on employers' sites</h2>
        <p className="mt-1 text-sm text-mute">Workday, iCIMS, Oracle, SuccessFactors, UKG and others only show their form to someone signed in to an account on that employer's site. If you have told Kestrel it may (<Link className="underline" href="/app/profile">Profile → Employer-site accounts</Link>), it registers you there the first time and signs in after that. The password it uses is kept by the extension in this browser, and is never sent to Kestrel.</p>
        <div className="mt-4"><JobSitePassword /></div>
      </section>

      <section className="card p-6">
        <h2 className="font-display text-2xl">4. Try it somewhere safe</h2>
        <p className="mt-1 text-sm text-mute">These are forms hosted by Kestrel that behave like real applicant systems. Nothing leaves this app, so you can see exactly what the extension does — including a submission — before using it on a real one.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <a className="btn" href="/practice/workday.html" target="_blank" rel="noreferrer">Multi-step practice application</a>
          <a className="btn" href="/practice/workday.html?account=1" target="_blank" rel="noreferrer">…with an account page in front</a>
          <a className="btn" href="/practice/apply.html?job=practice:acme:tpm" target="_blank" rel="noreferrer">One-page practice application</a>
          <a className="btn btn-ghost" href="/practice">What the practice employer received</a>
        </div>
      </section>

      <section className="card p-6">
        <h2 className="font-display text-2xl">What it can see and do</h2>
        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-sm">
          <li>It runs automatically only on applicant-system sites (Workday, Greenhouse, Lever, Ashby and similar) and on this app. Anywhere else it does nothing until you click its toolbar button.</li>
          <li>It fills fields; in Autopilot's submit mode it also presses Next and Submit. It does not read your email, browsing history or other tabs.</li>
          <li>It signs in to an employer's site only if you allowed that, only with the password you saved here, and never tries a password twice. It never answers a CAPTCHA.</li>
          <li>Eligibility and self-identification answers are sent only to a form that asks for them, and only the values you set.</li>
        </ul>
      </section>
    </div>
  );
}
