"use client";

import { useEffect, useState, type FormEvent, type ReactNode } from "react";
import { confirmSignUp, getCurrentUser, signIn, signOut, signUp } from "aws-amplify/auth";
import { configureAmplify } from "@/lib/auth/amplify";

type AuthMode = "signin" | "signup" | "confirm";

configureAmplify();

function messageFromError(error: unknown) {
  if (error instanceof Error) return error.message.replace(/^.*?: /, "");
  return "Authentication failed. Please try again.";
}

export default function AuthGate({ children }: { children: ReactNode }) {
  const [checking, setChecking] = useState(true);
  const [authenticated, setAuthenticated] = useState(false);
  const [email, setEmail] = useState("");

  useEffect(() => {
    getCurrentUser()
      .then((user) => { setEmail(user.signInDetails?.loginId ?? user.username); setAuthenticated(true); })
      .catch(() => setAuthenticated(false))
      .finally(() => setChecking(false));
  }, []);

  if (checking) return <AuthLoading />;
  if (!authenticated) return <AuthScreen onAuthenticated={(userEmail) => { setEmail(userEmail); setAuthenticated(true); }} />;

  return <div className="relative"><div className="mx-auto flex max-w-7xl items-center justify-end gap-3 px-4 pt-4 text-xs text-slate-400 sm:px-8"><span className="hidden sm:inline">Signed in as {email}</span><button className="button-secondary" onClick={async () => { await signOut(); setAuthenticated(false); }}>Sign out</button></div>{children}</div>;
}

function AuthScreen({ onAuthenticated }: { onAuthenticated: (email: string) => void }) {
  const [mode, setMode] = useState<AuthMode>("signin");
  const [email, setEmail] = useState("");
  const [name, setName] = useState("");
  const [password, setPassword] = useState("");
  const [code, setCode] = useState("");
  const [error, setError] = useState("");
  const [notice, setNotice] = useState("");
  const [loading, setLoading] = useState(false);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(""); setNotice(""); setLoading(true);
    try {
      if (mode === "signup") {
        const result = await signUp({ username: email.trim(), password, options: { userAttributes: { email: email.trim(), name: name.trim() } } });
        if (result.nextStep.signUpStep === "CONFIRM_SIGN_UP") { setMode("confirm"); setNotice("We sent a confirmation code to your email."); }
      } else if (mode === "confirm") {
        await confirmSignUp({ username: email.trim(), confirmationCode: code.trim() });
        setMode("signin"); setNotice("Your account is confirmed. Sign in to continue."); setCode("");
      } else {
        const result = await signIn({ username: email.trim(), password });
        if (result.isSignedIn) onAuthenticated(email.trim());
        else setNotice("Additional confirmation is required before signing in.");
      }
    } catch (authError) { setError(messageFromError(authError)); }
    finally { setLoading(false); }
  }

  const isConfirm = mode === "confirm";
  return <main className="flex min-h-screen items-center justify-center bg-[#07111f] px-4 py-8 text-slate-100"><section className="w-full max-w-md rounded-[2rem] border border-cyan-400/15 bg-gradient-to-br from-[#10283e] to-[#0b1728] p-6 shadow-2xl sm:p-8"><div className="text-center"><span className="rounded-full border border-cyan-300/30 bg-cyan-300/10 px-4 py-2 text-xs font-bold uppercase tracking-[0.25em] text-cyan-300">JourneyPilot</span><h1 className="mt-7 text-2xl font-bold">{isConfirm ? "Confirm your email" : mode === "signup" ? "Create your account" : "Welcome back"}</h1><p className="mt-2 text-sm leading-6 text-slate-400">{isConfirm ? `Enter the code sent to ${email}.` : "Your journeys stay connected to your own account."}</p></div>{error && <div role="alert" className="mt-6 rounded-xl border border-rose-400/30 bg-rose-950/40 px-3 py-2 text-sm text-rose-200">{error}</div>}{notice && <div className="mt-6 rounded-xl border border-cyan-400/20 bg-cyan-400/5 px-3 py-2 text-sm text-cyan-200">{notice}</div>}<form onSubmit={submit} className="mt-6 space-y-4">{!isConfirm && <div><label className="label">Email</label><input className="field w-full" type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" autoComplete="email" required /></div>}{mode === "signup" && <div><label className="label">Name</label><input className="field w-full" value={name} onChange={(event) => setName(event.target.value)} placeholder="Your name" autoComplete="name" required /></div>}{isConfirm ? <div><label className="label">Confirmation code</label><input className="field w-full text-center tracking-[0.4em]" value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))} inputMode="numeric" maxLength={6} placeholder="000000" required /></div> : <div><label className="label">Password</label><input className="field w-full" type="password" value={password} onChange={(event) => setPassword(event.target.value)} placeholder="Enter your password" autoComplete={mode === "signup" ? "new-password" : "current-password"} required /></div>}<button className="button w-full py-3" disabled={loading}>{loading ? "Please wait…" : isConfirm ? "Confirm email" : mode === "signup" ? "Create account" : "Sign in"}</button></form><div className="mt-6 text-center text-sm text-slate-500">{isConfirm ? <button className="font-semibold text-cyan-300 hover:text-cyan-200" onClick={() => { setMode("signup"); setError(""); }}>Use a different email</button> : <button className="font-semibold text-cyan-300 hover:text-cyan-200" onClick={() => { setMode(mode === "signin" ? "signup" : "signin"); setError(""); setNotice(""); }}>{mode === "signin" ? "Need an account? Sign up" : "Already have an account? Sign in"}</button>}</div></section></main>;
}

function AuthLoading() { return <main className="flex min-h-screen items-center justify-center bg-[#07111f] text-sm text-slate-400">Loading your JourneyPilot account…</main>; }
