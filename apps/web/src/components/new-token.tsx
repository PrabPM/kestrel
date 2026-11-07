"use client";
import { useState } from "react";
import { useRouter } from "next/navigation";
import { createPersonalToken } from "@/app/actions";

/** Makes a personal token and shows it once. */
export function NewToken() {
  const [label, setLabel] = useState("Claude Desktop");
  const [token, setToken] = useState("");
  const [busy, setBusy] = useState(false);
  const router = useRouter();
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap items-center gap-2">
        <input className="input !w-56" value={label} onChange={(e) => setLabel(e.target.value)} aria-label="What the token is for" />
        <button className="btn btn-primary btn-sm" disabled={busy} data-testid="make-token" onClick={async () => { setBusy(true); setToken(await createPersonalToken(label)); setBusy(false); router.refresh(); }}>{busy ? "Making…" : "Make a token"}</button>
      </div>
      {token ? <p className="text-sm">Copy it now, it is not shown again: <code className="select-all break-all rounded bg-sand px-1" data-testid="token">{token}</code></p> : <p className="text-sm text-mute">Anyone with a token can act on your Kestrel account: keep it like a password, and revoke it when you stop using it.</p>}
    </div>
  );
}
