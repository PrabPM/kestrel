import Link from "next/link";
import { Logo } from "@/components/ui";

export const metadata = { title: "Privacy" };

const OPERATOR = process.env.KESTREL_OPERATOR || "Kestrel";
const CONTACT = process.env.KESTREL_CONTACT_EMAIL || "privacy@kestrel.example";

export default function Privacy() {
  return (
    <main className="mx-auto max-w-3xl space-y-6 px-5 py-12 text-[15px] leading-relaxed">
      <Logo />
      <h1 className="display text-4xl">Privacy</h1>
      <p className="text-mute">Who runs this service: {OPERATOR}. Questions and requests: <a className="underline" href={`mailto:${CONTACT}`}>{CONTACT}</a>.</p>

      <h2 className="font-display text-2xl">What Kestrel keeps, and why</h2>
      <ul className="list-disc space-y-1 pl-5">
        <li><b>Your account and profile</b>: email, password (hashed), contact details, work history, education, skills, preferences, eligibility and the standing answers you set. Used to fill applications and rank roles.</li>
        <li><b>Your resume, answers and documents</b>: used to fill and draft answers. Self-identification answers (gender, race, veteran and disability status) are used only to answer those questions, only as you set them.</li>
        <li><b>Applications and Autopilot runs</b>: what was filled, where each value came from, and how each run ended. A run that did not go through keeps a capture of the form's structure (its questions and options), never your answers.</li>
        <li><b>Ratings and outcomes</b>: roles you rated, and what employers' replies said about each application (see "Email" below).</li>
      </ul>

      <h2 className="font-display text-2xl">Email</h2>
      <p>Kestrel reads email only if you choose to, in one of two ways:</p>
      <ul className="list-disc space-y-1 pl-5">
        <li><b>Gmail, in your browser.</b> The Kestrel extension asks Google for read-only access, keeps the access token in your browser, and reads only to find verification codes and links for sites you are applying to, and employers' replies to your applications. No email content is sent to Kestrel's servers. From replies, only the verdict reaches them: the kind of news (for example "interview"), the application it is about, and the sender's domain.</li>
        <li><b>Forwarding.</b> Mail you forward to your Kestrel address is stored for three days (long enough to use a code), then deleted. What it said about an application is kept.</li>
      </ul>
      <p><b>Google user data.</b> Kestrel's use and transfer of information received from Google APIs adheres to the <a className="underline" href="https://developers.google.com/terms/api-services-user-data-policy">Google API Services User Data Policy</a>, including the Limited Use requirements. Gmail data is used only to provide the features above. It is not sold, not used for advertising, not used to train AI models, and not read by people, except with your consent or where the law requires.</p>

      <h2 className="font-display text-2xl">The extension</h2>
      <p>It runs on job application pages and on Kestrel itself. The password you choose for employers' sites is stored in your browser's extension storage and is never sent to Kestrel's servers. Your Gmail access token stays in your browser too.</p>

      <h2 className="font-display text-2xl">Who else sees data</h2>
      <ul className="list-disc space-y-1 pl-5">
        <li><b>The employers you apply to</b> receive your application, as you would send it yourself.</li>
        <li><b>AI model providers</b> (for example Anthropic, or another model the service is set up with):
          <ul className="list-[circle] space-y-1 pl-5">
            <li>To draft answers: the question, the job description, and the passages of your record the answer needs.</li>
            <li>To rate a role: the role and your profile, without your contact details or self-identification answers.</li>
          </ul>
          Providers process this under their API terms, which do not let them train on it.</li>
        <li><b>Stripe</b> processes payments. Kestrel never sees your card.</li>
        <li><b>The email provider</b> that sends Kestrel's own messages (confirmation, password reset).</li>
      </ul>
      <p>Kestrel does not sell personal data or use it for advertising.</p>

      <h2 className="font-display text-2xl">Your control</h2>
      <p>Edit or delete anything on your profile at any time. Deleting your account (Profile → Delete account) deletes everything Kestrel holds about you, at once. Revoke Gmail access from the extension or from your Google account; revoke API tokens on the Connect page.</p>
      <p className="text-sm text-mute"><Link className="underline" href="/terms">Terms</Link></p>
    </main>
  );
}
