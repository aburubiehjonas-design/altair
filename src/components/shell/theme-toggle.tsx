"use client";
import { Moon, Sun } from "lucide-react";
import { useEffect, useState } from "react";

export function ThemeToggle() {
  const [theme, setTheme] = useState<"dark" | "light" | null>(null);
  useEffect(() => setTheme((document.documentElement.dataset.theme as "dark" | "light") ?? "dark"), []);
  const toggle = () => {
    const next = theme === "dark" ? "light" : "dark";
    document.documentElement.dataset.theme = next;
    try { localStorage.setItem("altair-theme", next); } catch { /* stockage indisponible : thème non mémorisé */ }
    setTheme(next);
  };
  return (
    <button type="button" onClick={toggle} className="grid h-9 w-9 place-items-center rounded-full text-muted hover:bg-surface-2 hover:text-fg" aria-label={theme === "dark" ? "Passer en mode clair" : "Passer en mode sombre"}>
      {theme === "light" ? <Moon className="h-4 w-4" /> : <Sun className="h-4 w-4" />}
    </button>
  );
}

/** Script anti-flash appliqué avant l'hydratation. */
export const themeInitScript = `try{var t=localStorage.getItem('altair-theme');if(!t){t=matchMedia('(prefers-color-scheme: light)').matches?'light':'dark'}document.documentElement.dataset.theme=t;if(localStorage.getItem('altair-nav')==='rail')document.documentElement.dataset.nav='rail'}catch(e){document.documentElement.dataset.theme='dark'}`;
