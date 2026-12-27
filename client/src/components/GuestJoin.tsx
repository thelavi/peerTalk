import { useState } from "react";
import { supabase } from "../lib/supabase";

/** Name-only entry for someone who opened an invite link without an account. */
export const GuestJoin: React.FC = () => {
  const [name, setName] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    const displayName =
      name.trim().slice(0, 64) ||
      `Guest ${Math.floor(1000 + Math.random() * 9000)}`;
    const { error } = await supabase.auth.signInAnonymously({
      options: { data: { display_name: displayName } },
    });
    if (error) {
      setError(error.message);
      setBusy(false);
    }
  };

  return (
    <form className="auth__form" onSubmit={submit}>
      <input
        aria-label="your name"
        placeholder="your name (optional)"
        value={name}
        onChange={(e) => setName(e.target.value)}
        maxLength={64}
        autoComplete="name"
      />
      {error && <p className="error">{error}</p>}
      <button type="submit" disabled={busy}>
        {busy ? "…" : "Continue as guest"}
      </button>
      <p className="muted">
        Your name, IP address and join time are recorded for 30 days.
      </p>
    </form>
  );
};
