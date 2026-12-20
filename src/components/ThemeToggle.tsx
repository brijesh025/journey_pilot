"use client";

import { useSyncExternalStore } from "react";

type Theme = "dark" | "light";
const STORAGE_KEY = "journeypilot-theme";
const CHANGED = "journeypilot-theme-change";

/** Runs before the first paint so a saved light theme never flashes dark. */
const applySavedTheme = `try{if(localStorage.getItem("${STORAGE_KEY}") === "light")document.documentElement.dataset.theme="light"}catch{}`;

export function ThemeScript() {
  return <script type={typeof window === "undefined" ? "text/javascript" : "text/plain"} suppressHydrationWarning dangerouslySetInnerHTML={{ __html: applySavedTheme }} />;
}

function subscribe(onChange: () => void) {
  window.addEventListener(CHANGED, onChange);
  return () => window.removeEventListener(CHANGED, onChange);
}

const currentTheme = (): Theme => document.documentElement.dataset.theme === "light" ? "light" : "dark";

export function ThemeToggle() {
  const theme = useSyncExternalStore<Theme>(subscribe, currentTheme, () => "dark");

  function change(next: Theme) {
    if (next === "light") document.documentElement.dataset.theme = "light";
    else delete document.documentElement.dataset.theme;
    try { localStorage.setItem(STORAGE_KEY, next); } catch { /* still works for this visit */ }
    window.dispatchEvent(new Event(CHANGED));
  }

  return (
    <div role="group" aria-label="Choose color theme" className="col-span-2 row-start-2 justify-self-center rounded-full border border-slate-700/80 bg-slate-950/65 p-1 shadow-lg shadow-slate-950/20 backdrop-blur-md sm:col-span-1 sm:col-start-2 sm:row-start-1">
      <div className="flex items-center gap-1">
        <button
          type="button"
          aria-pressed={theme === "light"}
          onClick={() => change("light")}
          className={`group inline-flex min-h-9 items-center gap-2 rounded-full px-3.5 text-xs font-semibold transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950 sm:px-4 ${theme === "light" ? "bg-cyan-400 text-slate-950 shadow-md shadow-cyan-400/20" : "text-slate-400 hover:bg-slate-800 hover:text-slate-100"}`}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className={`h-4 w-4 transition-transform group-hover:rotate-45 ${theme === "light" ? "text-slate-950" : "text-amber-300"}`}>
            <circle cx="12" cy="12" r="3.5" stroke="currentColor" strokeWidth="1.8" />
            <path d="M12 2v2m0 16v2M4.93 4.93l1.42 1.42m11.3 11.3 1.42 1.42M2 12h2m16 0h2M4.93 19.07l1.42-1.42m11.3-11.3 1.42-1.42" stroke="currentColor" strokeLinecap="round" strokeWidth="1.8" />
          </svg>
          <span>Light</span>
        </button>
        <button
          type="button"
          aria-pressed={theme === "dark"}
          onClick={() => change("dark")}
          className={`group inline-flex min-h-9 items-center gap-2 rounded-full px-3.5 text-xs font-semibold transition-all duration-200 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-cyan-300 focus-visible:ring-offset-2 focus-visible:ring-offset-slate-950 sm:px-4 ${theme === "dark" ? "bg-cyan-400 text-slate-950 shadow-md shadow-cyan-400/20" : "text-slate-400 hover:bg-slate-800 hover:text-slate-100"}`}
        >
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" className={`h-4 w-4 transition-transform group-hover:-rotate-12 ${theme === "dark" ? "text-slate-950" : "text-cyan-300"}`}>
            <path d="M20.2 15.3A8.5 8.5 0 0 1 8.7 3.8 8.6 8.6 0 1 0 20.2 15.3Z" stroke="currentColor" strokeLinecap="round" strokeLinejoin="round" strokeWidth="1.8" />
            <path d="m16.5 4.5.4 1.1 1.1.4-1.1.4-.4 1.1-.4-1.1-1.1-.4 1.1-.4.4-1.1Z" fill="currentColor" />
          </svg>
          <span>Dark</span>
        </button>
      </div>
    </div>
  );
}
