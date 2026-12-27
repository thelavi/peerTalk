import { useState } from "react";
import { useAuth } from "../hooks/useAuth";
import { Captcha, captchaEnabled } from "./Captcha";

export const LoginForm: React.FC = () => {
  const { signIn } = useAuth();
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [captcha, setCaptcha] = useState("");
  // a token works once, so a failed attempt needs a new widget
  const [captchaRound, setCaptchaRound] = useState(0);

  const submit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    setBusy(true);
    try {
      await signIn(email, password, captcha);
    } catch (err) {
      setError(err instanceof Error ? err.message : "Login failed");
      setCaptcha("");
      setCaptchaRound((n) => n + 1);
    } finally {
      setBusy(false);
    }
  };

  return (
    <form className="auth__form" onSubmit={submit}>
      <input
        type="email"
        placeholder="email"
        value={email}
        onChange={(e) => setEmail(e.target.value)}
        required
        autoComplete="email"
      />
      <input
        type="password"
        placeholder="password"
        value={password}
        onChange={(e) => setPassword(e.target.value)}
        required
        autoComplete="current-password"
      />
      <Captcha key={captchaRound} onToken={setCaptcha} />
      {error && <p className="error">{error}</p>}
      <button type="submit" disabled={busy || (captchaEnabled() && !captcha)}>
        {busy ? "…" : "Sign in"}
      </button>
    </form>
  );
};
