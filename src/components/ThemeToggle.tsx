"use client";

import { useSyncExternalStore } from "react";

type Theme = "dark" | "light";
const STORAGE_KEY = "journeypilot-theme";
const CHANGED = "journeypilot-theme-change";

/** Runs before the first paint so a saved light theme never flashes dark. */
const applySavedTheme = `try{if(localStorage.getItem("${STORAGE_KEY}")==="light")document.documentElement.dataset.theme="light"}catch{}`;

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
  const next: Theme = theme === "light" ? "dark" : "light";

  function change() {
    if (next === "light") document.documentElement.dataset.theme = "light";
    else delete document.documentElement.dataset.theme;
    try { localStorage.setItem(STORAGE_KEY, next); } catch { /* still works for this visit */ }
    window.dispatchEvent(new Event(CHANGED));
  }

  return <div className="pointer-events-none absolute inset-x-0 top-0 z-10"><div className="mx-auto flex max-w-7xl px-4 pt-4 sm:px-8"><button type="button" className="button-secondary pointer-events-auto" onClick={change} aria-label={`Switch to ${next} theme`}><span aria-hidden="true">{next === "light" ? "☀" : "☾"}</span> {next === "light" ? "Light" : "Dark"}</button></div></div>;
}
