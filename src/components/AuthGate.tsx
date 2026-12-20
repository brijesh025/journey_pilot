"use client";

import { createContext, useContext, useEffect, useState, type ReactNode } from "react";
import { getCurrentUser, signOut } from "aws-amplify/auth";
import { AuthScreen, type AuthMode } from "@/components/AuthScreen";
import { configureAmplify } from "@/lib/auth/amplify";

type AuthStatus = "checking" | "authenticated" | "guest";
type AuthContextValue = { status: AuthStatus; email: string; guestName: string; openAuth: (mode?: AuthMode) => void; openGuestPrompt: () => void; signOutUser: () => Promise<void> };

const AuthContext = createContext<AuthContextValue | null>(null);
configureAmplify();

export function useAuth() {
  const context = useContext(AuthContext);
  if (!context) throw new Error("useAuth must be used inside AuthGate");
  return context;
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
  const signOutUser = async () => { await signOut(); setEmail(""); setStatus("guest"); };
  const contextValue: AuthContextValue = { status, email, guestName, openAuth, openGuestPrompt: () => setGuestPrompt(true), signOutUser };

  return <AuthContext.Provider value={contextValue}><div className="relative">{children}{authMode && <AuthModal initialMode={authMode} onClose={() => setAuthMode(null)} onAuthenticated={(userEmail) => { setEmail(userEmail); setStatus("authenticated"); setAuthMode(null); }} />}{guestPrompt && <GuestPrompt onClose={() => setGuestPrompt(false)} onSave={(name) => { setGuestName(name); setGuestPrompt(false); }} onAuth={() => openAuth("signup")} />}</div></AuthContext.Provider>;
}

function AuthModal({ initialMode, onClose, onAuthenticated }: { initialMode: AuthMode; onClose: () => void; onAuthenticated: (email: string) => void }) {
  useEffect(() => {
    const closeOnEscape = (event: KeyboardEvent) => { if (event.key === "Escape") onClose(); };
    window.addEventListener("keydown", closeOnEscape);
    return () => window.removeEventListener("keydown", closeOnEscape);
  }, [onClose]);
  return <div className="fixed inset-0 z-50 overflow-y-auto bg-slate-950/80 backdrop-blur-sm"><div className="flex min-h-full items-center justify-center p-4"><div role="dialog" aria-modal="true" aria-labelledby="auth-title" className="relative w-full max-w-md">
    <button type="button" className="absolute right-4 top-4 z-10 flex h-9 w-9 items-center justify-center rounded-full text-xl text-slate-400 hover:bg-slate-800 hover:text-white" aria-label="Close" onClick={onClose}>×</button>
    <AuthScreen initialMode={initialMode} onAuthenticated={onAuthenticated} />
  </div></div></div>;
}

function GuestPrompt({ onClose, onSave, onAuth }: { onClose: () => void; onSave: (name: string) => void; onAuth: () => void }) {
  const [name, setName] = useState("");
  return <div className="fixed inset-0 z-40 flex items-center justify-center bg-slate-950/75 p-4 backdrop-blur-sm"><section className="w-full max-w-md rounded-[2rem] border border-cyan-400/20 bg-[#10283e] p-6 shadow-2xl sm:p-8"><p className="text-xs font-bold uppercase tracking-[0.2em] text-cyan-300">Before we continue</p><h2 className="mt-3 text-2xl font-bold text-white">How should we save this journey?</h2><p className="mt-2 text-sm leading-6 text-slate-400">Continue as a guest for this session, or create an account to keep trips across devices.</p><label className="label mt-6">Guest name</label><input className="field w-full" value={name} onChange={(event) => setName(event.target.value)} placeholder="What should we call you?" autoFocus /><button className="button mt-4 w-full py-3" disabled={!name.trim()} onClick={() => onSave(name.trim())}>Continue as guest</button><button className="mt-3 w-full rounded-xl border border-cyan-400/30 px-4 py-3 text-sm font-bold text-cyan-300 hover:bg-cyan-400/10" onClick={onAuth}>Sign up for better services</button><button className="mt-4 w-full text-sm text-slate-500 hover:text-slate-300" onClick={onClose}>Not now</button></section></div>;
}
