"use client";

import { createContext, useContext, useEffect, useState, type FormEvent, type ReactNode } from "react";
import { confirmResetPassword, confirmSignUp, getCurrentUser, resendSignUpCode, resetPassword, signIn, signOut, signUp } from "aws-amplify/auth";
import { configureAmplify } from "@/lib/auth/amplify";

type AuthMode = "signin" | "signup" | "confirm" | "forgot" | "reset";
type AuthStatus = "checking" | "authenticated" | "guest";
type CognitoError = { name?: string; message?: string };
type AuthContextValue = { status: AuthStatus; email: string; guestName: string; openAuth: (mode?: AuthMode) => void; openGuestPrompt: () => void };

const AuthContext = createContext<AuthContextValue | null>(null);
configureAmplify();

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthGate");
  return context;
}

function normalizeEmail(value: string) { return value.trim().toLowerCase(); }

function authMessage(error: unknown) {
  const cognito = error as CognitoError;
  switch (cognito.name) {
    case "NotAuthorizedException": return `Cognito rejected the sign-in (${cognito.name}): ${cognito.message ?? "no message returned"}`;
    case "UserNotFoundException": return "No account was found in this Cognito User Pool for that email.";
    case "UserNotConfirmedException": return "This account exists but its email is not confirmed yet.";
    case "UsernameExistsException": return "An account already exists for this email. Try signing in or reset the password.";
    case "AliasExistsException": return "This email is linked to another Cognito user. Remove the duplicate user or recover the original account.";
    case "CodeMismatchException": return "That code is not correct. Please check your email and try again.";
    case "ExpiredCodeException": return "That code has expired. Request a new code and try again.";
    case "LimitExceededException": return "Too many attempts. Please wait a few minutes before trying again.";
    case "InvalidPasswordException": return cognito.message ?? "Choose a stronger password and try again.";
    default: return cognito.name
      ? `Cognito sign-in failed (${cognito.name}): ${cognito.message ?? "no message returned"}`
      : cognito.message ?? "Authentication failed. Please try again.";
  }
}

export default function AuthGate({ children }: { children: ReactNode }) {
  const [status, setStatus] = useState<AuthStatus>("checking");
  const [email, setEmail] = useState("");
  const [guestName, setGuestName] = useState("");
  const [authMode, setAuthMode] = useState<AuthMode | null>(null);
  const [guestPrompt, setGuestPrompt] = useState(false);

  useEffect(() => {
    getCurrentUser().then((user) => { setEmail(user.signInDetails?.loginId ?? user.username); setStatus("authenticated"); }).catch(() => setStatus("guest"));
  }, []);

  const openAuth = (mode: AuthMode = "signin") => { setGuestPrompt(false); setAuthMode(mode); };
  const contextValue: AuthContextValue = { status, email, guestName, openAuth, openGuestPrompt: () => setGuestPrompt(true) };

  return <AuthContext.Provider value={contextValue}><div className="relative"><div className="mx-auto flex max-w-7xl items-center justify-end gap-3 px-4 pt-4 text-xs text-slate-400 sm:px-8">{status === "authenticated" ? <><span className="hidden sm:inline">Signed in as {email}</span><button className="button-secondary" onClick={async () => { await signOut(); setEmail(""); setStatus("guest"); }}>Sign out</button></> : <><span className="hidden sm:inline">Guest mode</span><button className="button-secondary" onClick={() => openAuth("signin")}>Sign in</button><button className="button" onClick={() => openAuth("signup")}>Sign up</button></>}</div>{children}{authMode && <AuthModal initialMode={authMode} onClose={() => setAuthMode(null)} onAuthenticated={(userEmail) => { setEmail(userEmail); setStatus("authenticated"); setAuthMode(null); }} />}{guestPrompt && <GuestPrompt onClose={() => setGuestPrompt(false)} onSave={(name) => { setGuestName(name); setGuestPrompt(false); }} onAuth={() => openAuth("signup")} />}</div></AuthContext.Provider>;
}

function AuthModal({ initialMode, onClose, onAuthenticated }: { initialMode: AuthMode; onClose: () => void; onAuthenticated: (email: string) => void }) {
  return <div className="fixed inset-0 z-50 flex items-center justify-center overflow-y-auto bg-slate-950/80 p-4 backdrop-blur-sm"><div className="relative w-full max-w-md"><button className="absolute right-4 top-4 z-10 text-xl text-slate-500 hover:text-white" aria-label="Close authentication dialog" onClick={onClose}>×</button><AuthScreen initialMode={initialMode} onAuthenticated={onAuthenticated} /></div></div>;
}

function GuestPrompt({ onClose, onSave, onAuth }: { onClose: () => void; onSave: (name: string) => void; onAuth: () => void }) {
  const [name, setName] = useState("");
  return <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"><section className="w-full max-w-md rounded-[2rem] border border-cyan-400/20 bg-[#10283e] p-6 shadow-2xl sm:p-8"><p className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-300">Before we continue</p><h2 className="mt-3 text-2xl font-bold text-white">How should we save this journey?</h2><p className="mt-2 text-sm leading-6 text-slate-400">Continue as a guest for this session, or create an account to keep trips across devices.</p><label className="label mt-6">Guest name</label><input className="field w-full" value={name} onChange={(event) => setName(event.target.value)} placeholder="What should we call you?" autoFocus /><button className="button mt-4 w-full py-3" disabled={!name.trim()} onClick={() => onSave(name.trim())}>Continue as guest</button><button className="mt-3 w-full rounded-xl border border-cyan-400/30 px-4 py-3 text-sm font-bold text-cyan-300 hover:bg-cyan-400/10" onClick={onAuth}>Sign up for better services</button><button className="mt-4 w-full text-sm text-slate-500 hover:text-slate-300" onClick={onClose}>Not now</button></section></div>;
}

function AuthScreen({ initialMode, onAuthenticated }: { initialMode: AuthMode; onAuthenticated: (email: string) => void }) {
  const [mode, setMode] = useState<AuthMode>(initialMode);
  const [name, setName] = useState(""); const [email, setEmail] = useState(""); const [password, setPassword] = useState(""); const [code, setCode] = useState(""); const [showPassword, setShowPassword] = useState(false); const [error, setError] = useState(""); const [notice, setNotice] = useState(""); const [loading, setLoading] = useState(false);
  function changeMode(nextMode: AuthMode) { setMode(nextMode); setError(""); setNotice(""); setCode(""); setPassword(""); setShowPassword(false); }
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault(); setError(""); setNotice(""); setLoading(true); const username = normalizeEmail(email);
    try {
      if (mode === "signup") { const result = await signUp({ username, password, options: { userAttributes: { email: username, name: name.trim() } } }); if (result.nextStep.signUpStep === "CONFIRM_SIGN_UP") { setMode("confirm"); setNotice(`We sent a confirmation code to ${username}.`); } }
      else if (mode === "confirm") { await confirmSignUp({ username, confirmationCode: code.trim() }); setMode("signin"); setNotice("Email confirmed. You can sign in now."); setCode(""); }
      else if (mode === "forgot") { const result = await resetPassword({ username }); if (result.nextStep.resetPasswordStep === "CONFIRM_RESET_PASSWORD_WITH_CODE") { setMode("reset"); setNotice("If an account exists for this email, a reset code has been sent."); } }
      else if (mode === "reset") { await confirmResetPassword({ username, confirmationCode: code.trim(), newPassword: password }); setMode("signin"); setNotice("Password reset successfully. Sign in with your new password."); setCode(""); setPassword(""); }
      else {
        const result = await signIn({
          username,
          password,
          options: {
            authFlowType: "USER_AUTH",
            preferredChallenge: "PASSWORD_SRP",
          },
        });
        if (result.isSignedIn) onAuthenticated(username); else setNotice("Additional confirmation is required before signing in.");
      }
    } catch (authError) { const typedError = authError as CognitoError; if (typedError.name === "UserNotConfirmedException") { setMode("confirm"); setNotice("Confirm your email before signing in. You can request a new code below."); } setError(authMessage(authError)); }
    finally { setLoading(false); }
  }
  async function resendConfirmationCode() { setError(""); setNotice(""); setLoading(true); try { await resendSignUpCode({ username: normalizeEmail(email) }); setNotice("A new confirmation code was sent to your email."); } catch (authError) { setError(authMessage(authError)); } finally { setLoading(false); } }
  async function resendResetCode() { setError(""); setNotice(""); setLoading(true); try { await resetPassword({ username: normalizeEmail(email) }); setNotice("If an account exists for this email, a new reset code has been sent."); } catch (authError) { setError(authMessage(authError)); } finally { setLoading(false); } }
  const isCodeMode = mode === "confirm" || mode === "reset"; const title = mode === "signup" ? "Create your account" : mode === "confirm" ? "Confirm your email" : mode === "forgot" ? "Reset your password" : mode === "reset" ? "Choose a new password" : "Welcome back"; const description = mode === "confirm" ? `Enter the code sent to ${normalizeEmail(email)}.` : mode === "reset" ? "Enter the reset code and choose a new password." : mode === "forgot" ? "Enter your email and we’ll send a reset code if an account exists." : "Sign in to keep your journeys connected to your account.";
  return <main className="flex min-h-[min(700px,100vh)] items-center justify-center rounded-[2rem] bg-[#07111f] px-4 py-8 text-slate-100"><section className="w-full max-w-md rounded-[2rem] border border-cyan-400/15 bg-gradient-to-br from-[#10283e] to-[#0b1728] p-6 shadow-2xl sm:p-8"><div className="text-center"><span className="rounded-full border border-cyan-300/30 bg-cyan-300/10 px-4 py-2 text-xs font-bold uppercase tracking-[0.25em] text-cyan-300">JourneyPilot</span><h1 className="mt-7 text-2xl font-bold">{title}</h1><p className="mt-2 text-sm leading-6 text-slate-400">{description}</p></div>{error && <div role="alert" className="mt-6 rounded-xl border border-rose-400/30 bg-rose-950/40 px-3 py-2 text-sm leading-5 text-rose-200">{error}</div>}{notice && <div className="mt-6 rounded-xl border border-cyan-400/20 bg-cyan-400/5 px-3 py-2 text-sm leading-5 text-cyan-200">{notice}</div>}<form onSubmit={submit} className="mt-6 space-y-4">{mode === "signup" && <div><label className="label">Your name</label><input className="field w-full" value={name} onChange={(event) => setName(event.target.value)} placeholder="Enter your name" autoComplete="name" required /></div>}<div><label className="label">Email address</label><input className="field w-full" type="email" value={email} onChange={(event) => setEmail(event.target.value)} placeholder="you@example.com" autoComplete="email" required disabled={isCodeMode} /></div>{isCodeMode && <div><label className="label">Verification code</label><input className="field w-full text-center tracking-[0.45em]" value={code} onChange={(event) => setCode(event.target.value.replace(/\D/g, ""))} inputMode="numeric" maxLength={6} placeholder="000000" required /></div>}{(mode === "signup" || mode === "signin" || mode === "reset") && <PasswordField label={mode === "reset" ? "New password" : "Password"} value={password} onChange={setPassword} show={showPassword} onToggle={() => setShowPassword((current) => !current)} autoComplete={mode === "signup" ? "new-password" : "current-password"} />}<button className="button w-full py-3" disabled={loading}>{loading ? "Please wait…" : mode === "signup" ? "Create account" : mode === "confirm" ? "Confirm email" : mode === "forgot" ? "Send reset code" : mode === "reset" ? "Reset password" : "Sign in"}</button></form>{mode === "confirm" && <button className="mt-4 w-full text-center text-sm font-semibold text-cyan-300 hover:text-cyan-200" onClick={resendConfirmationCode} disabled={loading}>Resend confirmation code</button>}{mode === "reset" && <button className="mt-4 w-full text-center text-sm font-semibold text-cyan-300 hover:text-cyan-200" onClick={resendResetCode} disabled={loading}>Resend reset code</button>}{mode === "signin" && <button className="mt-4 w-full text-center text-sm font-semibold text-slate-400 hover:text-cyan-300" onClick={() => changeMode("forgot")}>Forgot password?</button>}<div className="mt-6 border-t border-slate-800 pt-5 text-center text-sm text-slate-500">{mode === "confirm" || mode === "reset" || mode === "forgot" ? <button className="font-semibold text-cyan-300 hover:text-cyan-200" onClick={() => changeMode("signin")}>Back to sign in</button> : <button className="font-semibold text-cyan-300 hover:text-cyan-200" onClick={() => changeMode(mode === "signin" ? "signup" : "signin")}>{mode === "signin" ? "Need an account? Sign up" : "Already have an account? Sign in"}</button>}</div></section></main>;
}

function PasswordField({ label, value, onChange, show, onToggle, autoComplete }: { label: string; value: string; onChange: (value: string) => void; show: boolean; onToggle: () => void; autoComplete: string }) { return <div><label className="label">{label}</label><div className="relative"><input className="field w-full pr-12" type={show ? "text" : "password"} value={value} onChange={(event) => onChange(event.target.value)} placeholder="Enter your password" autoComplete={autoComplete} required /><button type="button" aria-label={show ? "Hide password" : "Show password"} className="password-toggle" onClick={onToggle}>{show ? "Hide" : "Show"}</button></div>{label === "Password" && <p className="mt-1 text-[11px] text-slate-500">Use at least 8 characters with uppercase, lowercase, number, and symbol.</p>}</div>; }
