import Link from "next/link";
import { ConnectExtension, JobSitePassword } from "@/components/client";
import { requireUser } from "@/lib/auth";

export const metadata = { title: "Extension" };

export default async function ExtensionPage() {
  await requireUser();
  return (
    <div className="max-w-3xl space-y-6">
      <h1 className="display text-4xl">Browser extension</h1>

      <section className="card p-6">
        <h2 className="font-display text-2xl">Connection</h2>
        <div className="mt-4"><ConnectExtension /></div>
        <details className="mt-4 text-sm">
          <summary className="cursor-pointer font-medium">Install in Chrome</summary>
          <ol className="mt-3 list-decimal space-y-1.5 pl-5 text-mute">
            <li>Run <code>npm run build:ext</code> from the project folder if the extension has not been built.</li>
            <li>Open <code>chrome://extensions</code> and enable <strong>Developer mode</strong>.</li>
            <li>Choose <strong>Load unpacked</strong>, select <code>apps/extension/dist</code>, then reload this page.</li>
          </ol>
        </details>
      </section>

      <section className="card p-6">
        <h2 className="font-display text-2xl">Employer-site accounts</h2>
        <p className="mt-1 text-sm text-mute">Passwords stay in this browser. Manage account creation and sign-in in <Link className="underline" href="/app/profile">Profile</Link>.</p>
        <div className="mt-4"><JobSitePassword /></div>
      </section>

      <section className="card p-6">
        <h2 className="font-display text-2xl">Practice applications</h2>
        <p className="mt-1 text-sm text-mute">Practice submissions stay in Kestrel.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          <a className="btn" href="/practice/workday.html" target="_blank" rel="noreferrer">Multi-step form</a>
          <a className="btn" href="/practice/workday.html?account=1" target="_blank" rel="noreferrer">Multi-step form with sign-in</a>
          <a className="btn" href="/practice/apply.html?job=practice:acme:tpm" target="_blank" rel="noreferrer">One-page form</a>
          <a className="btn btn-ghost" href="/practice">Practice submissions</a>
        </div>
      </section>

      <details className="card p-6 text-sm">
        <summary className="cursor-pointer font-semibold">Extension permissions</summary>
        <ul className="mt-3 list-disc space-y-1.5 pl-5 text-mute">
          <li>Autofill runs on supported job sites. On other sites, use the toolbar button.</li>
          <li>Autopilot can submit applications. Employer-site sign-in requires permission in Profile.</li>
          <li>Gmail access is optional and requires a separate connection.</li>
        </ul>
      </details>
    </div>
  );
}
