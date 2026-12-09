"use client";

import { useState, type FormEvent } from "react";
import {
  ArrowLeft,
  CheckCircle2,
  Database,
  Eye,
  EyeOff,
  LockKeyhole,
  LoaderCircle,
  ShieldCheck,
  Sparkles,
} from "lucide-react";
import { api, type Session } from "../_lib";

type Props = {
  onAuthenticated: (session: Session) => void;
  disabledMessage?: string;
};

export function Login({ onAuthenticated, disabledMessage }: Props) {
  const [showPassword, setShowPassword] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    const form = new FormData(event.currentTarget);
    try {
      const session = await api<Session>("/login", {
        method: "POST",
        body: JSON.stringify({ username: form.get("username"), password: form.get("password") }),
      });
      onAuthenticated(session);
    } catch (loginError: any) {
      setError(loginError.message ?? "Sign in failed");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="dp-login">
      <section className="dp-login-story" aria-hidden="true">
        <div className="dp-login-orb dp-login-orb-a" />
        <div className="dp-login-orb dp-login-orb-b" />
        <div className="dp-login-story-inner">
          <a className="dp-brand dp-brand-light" href="/login">
            <span className="dp-brand-mark"><Database size={20} /></span>
            <span className="dp-brand-copy">
              adzone<span>Developer workspace</span>
            </span>
          </a>

          <div className="dp-login-headline">
            <p className="dp-kicker"><Sparkles size={13} /> Private operations console</p>
            <h1>Fix the record.<br />Keep the story.</h1>
            <p>
              A separate, audited doorway into your business data. Correct a mistaken
              payment, fix a wrong quantity, and every change keeps its reason and
              before/after trail.
            </p>
          </div>

          <ul className="dp-login-points">
            <li><CheckCircle2 size={16} /> Separate developer database &amp; credentials</li>
            <li><CheckCircle2 size={16} /> Payment and stock corrections reconcile automatically</li>
            <li><CheckCircle2 size={16} /> Every edit is written to the audit log</li>
          </ul>

          <div className="dp-login-foot">
            <LockKeyhole size={14} />
            Session cookies are httpOnly, same-site and expire automatically.
          </div>
        </div>
      </section>

      <section className="dp-login-panel">
        <div className="dp-login-card">
          <a className="dp-back" href="/login"><ArrowLeft size={16} /> Back to POS</a>
          <div className="dp-login-icon"><ShieldCheck size={26} /></div>
          <p className="dp-kicker dp-kicker-dark">Adzone / developer tools</p>
          <h2>Welcome back</h2>
          <p className="dp-login-sub">Sign in with the credentials stored in your separate developer database.</p>

          {disabledMessage ? (
            <div className="dp-blocked" role="alert">
              <strong>Developer portal unavailable</strong>
              <p>{disabledMessage}</p>
            </div>
          ) : (
            <form onSubmit={submit} className="dp-login-form">
              <label className="dp-label">
                Developer username
                <input name="username" autoComplete="username" required autoFocus maxLength={120} placeholder="developer" />
              </label>
              <label className="dp-label">
                Password
                <span className="dp-input-with-action">
                  <input
                    name="password"
                    type={showPassword ? "text" : "password"}
                    autoComplete="current-password"
                    required
                    maxLength={200}
                    placeholder="••••••••••••"
                  />
                  <button type="button" aria-label={showPassword ? "Hide password" : "Show password"} onClick={() => setShowPassword((value) => !value)}>
                    {showPassword ? <EyeOff size={17} /> : <Eye size={17} />}
                  </button>
                </span>
              </label>
              {error && <div className="dp-alert dp-alert-error" role="alert">{error}</div>}
              <button className="dp-btn dp-btn-primary dp-btn-lg" disabled={busy}>
                {busy ? <LoaderCircle size={18} className="dp-spin" /> : <ShieldCheck size={18} />}
                {busy ? "Opening workspace…" : "Open developer workspace"}
              </button>
            </form>
          )}

          <p className="dp-login-note">
            <Database size={14} /> Authentication uses its own database — never your shop users.
          </p>
        </div>
      </section>
    </main>
  );
}
