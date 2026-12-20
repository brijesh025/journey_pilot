"use client";

import { useState, type FormEvent } from "react";
import { confirmResetPassword, confirmSignUp, resendSignUpCode, resetPassword, signIn, signUp } from "aws-amplify/auth";
import { authMessage, errorName, missingFromPassword } from "@/lib/auth/messages";

export type AuthMode = "signin" | "signup" | "confirm" | "forgot" | "reset";

/** A shared account for hackathon judges. It is public on purpose, so it must never hold private data. */
const demoAccount = { email: "sbrijesh738@gmail.com", password: "Passit@1234" };

const screens: Record<AuthMode, { title: string; description: string; action: string }> = {
  signin: { title: "Welcome back", description: "Sign in to save journeys and get email alerts.", action: "Sign in" },
  signup: { title: "Create your account", description: "Save journeys and get an email when a connection is at risk.", action: "Create account" },
  confirm: { title: "Confirm your email", description: "Enter the 6-digit code we emailed you.", action: "Confirm email" },
  forgot: { title: "Reset your password", description: "Enter your email and we'll send you a code.", action: "Send code" },
  reset: { title: "Choose a new password", description: "Enter the code we emailed you and a new password.", action: "Save new password" },
};

const linkButton = "font-semibold text-cyan-300 hover:text-cyan-200 hover:underline disabled:opacity-50";
const normalizeEmail = (value: string) => value.trim().toLowerCase();

export function AuthScreen({ initialMode, onAuthenticated }: { initialMode: AuthMode; onAuthenticated: (email: string) => void }) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [name, setName] = useState("");
  const [email, setEmail] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);
  const screen = screens[mode];
  const username = normalizeEmail(email);
  const needsCode = mode === "confirm" || mode === "reset";
  const choosingPassword = mode === "signup" || mode === "reset";

  function show(nextMode: AuthMode, message = "") {
    setMode(nextMode); setError(""); setNotice(message); setCode("");
    // The password is kept while confirming, so the user can be signed in straight after.
    if (nextMode !== "confirm") setPassword("");
  }

  /** Runs one request and turns any failure into a message the user can act on. */
  async function run(task: () => Promise<void>) {
    setError(""); setNotice(""); setLoading(true);
    try { await task(); }
    catch (failure) {
      console.warn("Account request failed:", errorName(failure));
      if (errorName(failure) === "UserNotConfirmedException") show("confirm");
      setError(authMessage(failure));
    } finally { setLoading(false); }
  }

  async function signInWith(address: string, secret: string) {
    const result = await signIn({ username: address, password: secret, options: { authFlowType: "USER_AUTH", preferredChallenge: "PASSWORD_SRP" } })
      .catch((failure) => {
        // Already signed in, for example in another tab: load the page again to pick that up.
        if (errorName(failure) !== "UserAlreadyAuthenticatedException") throw failure;
        window.location.reload();
        return null;
      });
    if (!result) return;
    if (result.isSignedIn) onAuthenticated(address);
    else if (result.nextStep.signInStep === "CONFIRM_SIGN_UP") show("confirm", "Confirm your email before you sign in. You can ask for a new code below.");
    else if (result.nextStep.signInStep === "RESET_PASSWORD") show("forgot", "You need to set a new password before you sign in.");
    else setError("This account needs an extra sign-in step that we don't support yet.");
  }

  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (choosingPassword) {
      const missing = missingFromPassword(password);
      if (missing.length) { setNotice(""); setError(`Your password still needs ${missing.join(", ")}.`); return; }
    }
    void run(async () => {
      if (mode === "signin") await signInWith(username, password);
      else if (mode === "signup") {
        const result = await signUp({ username, password, options: { userAttributes: { email: username, name: name.trim() } } });
        if (result.nextStep.signUpStep === "CONFIRM_SIGN_UP") show("confirm", `We sent a code to ${username}. Check your spam folder if you don't see it.`);
        else show("signin", "Your account is ready. You can sign in now.");
      } else if (mode === "confirm") {
        await confirmSignUp({ username, confirmationCode: code });
        if (password) await signInWith(username, password);
        else show("signin", "Your email is confirmed. You can sign in now.");
      } else if (mode === "forgot") {
        await resetPassword({ username });
        show("reset", `If ${username} has an account, we've sent a code to it.`);
      } else {
        await confirmResetPassword({ username, confirmationCode: code, newPassword: password });
        show("signin", "Your password is changed. Sign in with the new one.");
      }
    });
  }

  const sendCodeAgain = () => run(async () => {
    if (mode === "confirm") await resendSignUpCode({ username });
    else await resetPassword({ username });
    setNotice(`We sent a new code to ${username}.`);
  });

  function useDemoAccount() {
    setEmail(demoAccount.email); setPassword(demoAccount.password);
    void run(() => signInWith(demoAccount.email, demoAccount.password));
  }

  return <section className="rounded-3xl border border-cyan-400/15 bg-gradient-to-br from-[#10283e] to-[#0b1728] p-6 text-slate-100 shadow-2xl sm:p-8">
    <p className="text-sm font-semibold text-cyan-300">JourneyPilot</p>
    <h1 id="auth-title" className="mt-1 text-2xl font-bold">{screen.title}</h1>
    <p className="mt-2 text-sm leading-6 text-slate-400">{screen.description}</p>

    {notice && <p role="status" className="mt-5 rounded-xl border border-cyan-400/25 bg-cyan-400/5 px-4 py-3 text-sm leading-6 text-cyan-200">{notice}</p>}
    {error && <p role="alert" className="mt-5 rounded-xl border border-rose-400/35 bg-rose-400/10 px-4 py-3 text-sm leading-6 text-rose-200">{error}</p>}

    <form onSubmit={submit} className="mt-5 space-y-4">
      {mode === "signup" && <div><label className="label" htmlFor="auth-name">Your name</label><input id="auth-name" className="field w-full" value={name} onChange={(event) => setName(event.target.value)} autoComplete="name" required /></div>}
      <div><label className="label" htmlFor="auth-email">Email address</label><input id="auth-email" className="field w-full disabled:opacity-70" type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" autoComplete="email" required disabled={needsCode} /></div>
      {needsCode && <div><label className="label" htmlFor="auth-code">6-digit code</label><input id="auth-code" className="field w-full text-center text-lg tracking-[0.4em]" value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))} inputMode="numeric" autoComplete="one-time-code" minLength={6} maxLength={6} required /></div>}
      {(mode === "signin" || choosingPassword) && <PasswordField label={mode === "reset" ? "New password" : "Password"} value={password} onChange={setPassword} isNew={choosingPassword} />}
      {mode === "signin" && <p className="text-right text-sm"><button type="button" className={linkButton} onClick={() => show("forgot")}>Forgot password?</button></p>}
      <button className="button w-full py-3" disabled={loading}>{loading ? "Please wait…" : screen.action}</button>
    </form>

    {needsCode && <p className="mt-4 text-center text-sm text-slate-400">Didn&apos;t get it? <button type="button" className={linkButton} onClick={() => void sendCodeAgain()} disabled={loading}>Send a new code</button></p>}

    {mode === "signin" && <div className="mt-5 rounded-xl border border-slate-700 bg-slate-950/40 p-4">
      <p className="text-sm font-bold text-white">Just looking? Use the demo account</p>
      <dl className="mt-2 grid grid-cols-[auto_minmax(0,1fr)] gap-x-3 gap-y-1 text-sm">
        <dt className="text-slate-400">Email</dt><dd className="break-all font-medium text-slate-200">{demoAccount.email}</dd>
        <dt className="text-slate-400">Password</dt><dd className="font-medium text-slate-200">{demoAccount.password}</dd>
      </dl>
      <button type="button" className="button-secondary mt-3 w-full py-2.5 text-sm" onClick={useDemoAccount} disabled={loading}>Sign in with the demo account</button>
      <p className="mt-2 text-xs leading-5 text-slate-400">Everyone shares this account, so don&apos;t save private trips or PNRs in it.</p>
    </div>}

    <p className="mt-6 border-t border-slate-800 pt-5 text-center text-sm text-slate-400">
      {mode === "signin" ? <>New here? <button type="button" className={linkButton} onClick={() => show("signup")}>Create an account</button></>
        : mode === "signup" ? <>Already have an account? <button type="button" className={linkButton} onClick={() => show("signin")}>Sign in</button></>
        : <button type="button" className={linkButton} onClick={() => show("signin")}>Back to sign in</button>}
    </p>
  </section>;
}

function PasswordField({ label, value, onChange, isNew }: { label: string; value: string; onChange: (value: string) => void; isNew: boolean }) {
  const [visible, setVisible] = useState(false);
  const missing = missingFromPassword(value);
  return <div>
    <label className="label" htmlFor="auth-password">{label}</label>
    <div className="relative">
      <input id="auth-password" className="password-input field w-full pr-12" type={visible ? "text" : "password"} value={value} onChange={(event) => onChange(event.target.value)} autoComplete={isNew ? "new-password" : "current-password"} aria-describedby={isNew ? "auth-password-help" : undefined} required />
      <button type="button" aria-label={visible ? "Hide password" : "Show password"} title={visible ? "Hide password" : "Show password"} className="password-toggle" onClick={() => setVisible((current) => !current)}>
        <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
          <path d="M2.5 12S6 5.5 12 5.5 21.5 12 21.5 12 18 18.5 12 18.5 2.5 12 2.5 12Z" /><circle cx="12" cy="12" r="3" />
          {visible && <path d="m4 20 16-16" />}
        </svg>
      </button>
    </div>
    {isNew && <p id="auth-password-help" className={`mt-1.5 text-xs leading-5 ${value && !missing.length ? "text-emerald-300" : "text-slate-400"}`}>{!value ? "Use 8 or more characters with an uppercase letter, a lowercase letter, a number and a symbol." : missing.length ? `Still needs ${missing.join(", ")}.` : "Strong enough."}</p>}
  </div>;
}
