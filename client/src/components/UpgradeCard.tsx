import { useState } from "react";
import { supabase } from "../lib/supabase";

type Step = "email" | "code" | "password" | "done";

/**
 * Turns a guest into a full account. The user id stays the same, so their
 * history comes with them. Supabase only accepts a password once the email
 * has been verified, hence the three steps.
 */
export const UpgradeCard: React.FC<{ onStart: () => void }> = ({ onStart }) => {
  const [step, setStep] = useState<Step>("email");
  const [value, setValue] = useState("");
  const [email, setEmail] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    // keep the card on screen after verification makes us a normal user
    onStart();
    const { error } =
      step === "email"
        ? await supabase.auth.updateUser({ email: value })
        : step === "code"
          ? await supabase.auth.verifyOtp({
              email,
              token: value.trim(),
              type: "email_change",
            })
          : await supabase.auth.updateUser({ password: value });
    setBusy(false);
    if (error) {
      setError(error.message);
      return;
    }
    if (step === "email") setEmail(value);
    setStep(step === "email" ? "code" : step === "code" ? "password" : "done");
    setValue("");
  };

  if (step === "done") {
    return <p>Account saved. You can now sign in with {email}.</p>;
  }

  const field = {
    email: { label: "email", type: "email", button: "Send code" },
    code: { label: "6-digit code", type: "text", button: "Verify" },
    password: { label: "new password", type: "password", button: "Save account" },
  }[step];

  return (
    <form className="upgrade" onSubmit={submit}>
      <h2>Save your history</h2>
      <p className="muted">
        {step === "code"
          ? `Enter the code we sent to ${email}.`
          : "Guest history is lost if you sign out or clear this browser."}
      </p>
      <div className="lobby__create">
        <input
          aria-label={field.label}
          placeholder={field.label}
          type={field.type}
          value={value}
          onChange={(e) => setValue(e.target.value)}
          minLength={step === "password" ? 8 : undefined}
          required
        />
        <button type="submit" disabled={busy}>
          {busy ? "…" : field.button}
        </button>
      </div>
      {error && <p className="error">{error}</p>}
    </form>
  );
};
