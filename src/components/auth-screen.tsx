"use client";

import { useState, type FormEvent } from "react";
import { createAuthClient } from "better-auth/react";
import { ArrowRight, BookOpen, FileText, Quote } from "lucide-react";

export const authClient = createAuthClient();

export function Brand() {
  return <span className="brand"><span className="brand-icon"><BookOpen size={19} strokeWidth={2.1} /></span>Folio</span>;
}

export function AuthScreen() {
  const [creating, setCreating] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    setBusy(true);
    setError("");
    const form = new FormData(event.currentTarget);
    const credentials = { email: String(form.get("email")).trim(), password: String(form.get("password")) };

    try {
      const result = creating
        ? await authClient.signUp.email({ ...credentials, name: String(form.get("name")).trim() })
        : await authClient.signIn.email(credentials);
      if (result.error) {
        setError(result.error.message ?? "Unable to access your account. Try again.");
      }
    } catch {
      setError("Could not connect. Try again in a moment.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <main className="auth-shell">
      <section className="auth-main">
        <div className="auth-brand"><Brand /></div>
        <div className="auth-content">
          <h1>{creating ? "Create your account" : "Welcome back"}</h1>
          <p className="auth-intro">{creating ? "Start a private library for your PDFs." : "Sign in to chat with your documents."}</p>
          <form className="auth-form" onSubmit={submit}>
            {creating && <label>Name<input name="name" autoComplete="name" required maxLength={80} /></label>}
            <label>Email address<input name="email" type="email" autoComplete="email" placeholder="you@example.com" required maxLength={254} /></label>
            <label>
              Password
              <input name="password" type="password" autoComplete={creating ? "new-password" : "current-password"} required minLength={8} maxLength={128} placeholder={creating ? "At least 8 characters" : "Enter your password"} />
            </label>
            {error && <p className="inline-error" role="alert">{error}</p>}
            <button className="button primary auth-submit" disabled={busy} type="submit">
              {busy ? "Please wait…" : creating ? "Create account" : "Sign in"} <ArrowRight size={17} />
            </button>
          </form>
          <p className="auth-switch">
            {creating ? "Already have an account? " : "New to Folio? "}
            <button className="text-button" type="button" disabled={busy} onClick={() => {
              setError("");
              setCreating(!creating);
            }}>{creating ? "Sign in" : "Create an account"}</button>
          </p>
        </div>
      </section>
      <aside className="auth-feature">
        <div className="feature-inner">
          <span className="feature-icon"><Quote size={22} /></span>
          <h2>Find the answer.<br />Read the source.</h2>
          <p>Ask questions across your private PDF library and see the passage behind each answer.</p>
          <div className="example-card">
            <div className="example-document"><FileText size={16} /> Travel policy.pdf <span>Page 4</span></div>
            <p className="example-question">How long do I have to submit an expense?</p>
            <p>Submit expenses within 30 days of returning from your trip. <span className="example-marker">1</span></p>
          </div>
        </div>
      </aside>
    </main>
  );
}
