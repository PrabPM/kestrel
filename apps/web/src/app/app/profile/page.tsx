import { deleteAccount, setFamilies } from "@/app/actions";
import { ProfileEditor } from "@/components/profile-editor";
import { requireUser } from "@/lib/auth";
import { FAMILIES } from "@/lib/jobs/roles";
import { primaryResume } from "@/lib/queries";

export const metadata = { title: "Profile" };

export default async function ProfilePage() {
  const user = await requireUser();
  const resume = await primaryResume(user.id);
  return (
    <div className="max-w-3xl">
      <h1 className="display text-4xl">Profile</h1>
      <p className="mt-2 text-mute">The single source for every application. What is not here does not get filled.</p>

      <form action={setFamilies} className="card mt-6 p-6">
        <h2 className="font-display text-2xl">Role families</h2>
        <p className="mt-1 text-sm text-mute">Your feed shows only these. Leave them all off to see every kind of role.</p>
        <div className="mt-4 flex flex-wrap gap-2">
          {FAMILIES.map((f) => <label key={f.id} className="chip cursor-pointer !py-1.5"><input type="checkbox" name="family" value={f.id} defaultChecked={user.families.includes(f.id)} /> {f.label}</label>)}
        </div>
        <button className="btn btn-sm mt-4">Update feed</button>
      </form>

      <div className="mt-6"><ProfileEditor initial={user.profile} resumeName={resume?.filename ?? null} /></div>

      <section className="card mt-6 border-[#f1d3c3] p-6">
        <h2 className="font-display text-2xl">Delete account</h2>
        <p className="mt-1 text-sm text-mute">Removes your profile, resume, saved answers, tracker and queue from Kestrel. This cannot be undone.</p>
        <form action={deleteAccount}><button className="btn btn-sm mt-4 !border-rust !text-rust-dark">Delete my account and data</button></form>
      </section>
    </div>
  );
}
