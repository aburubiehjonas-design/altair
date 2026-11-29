"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Sparkles } from "lucide-react";

const KEY = "altair.nouveautes.vues";
const EVENT = "altair:nouveautes-vues";

function readSeen(): string | null {
  try { return window.localStorage.getItem(KEY); } catch { return null; }
}

/**
 * Lien « Nouveautés » de la barre latérale, avec une pastille tant que la dernière version n'a pas été consultée.
 * `seen` vient du compte (suit la personne d'un appareil à l'autre) ; le navigateur sert seulement à masquer la pastille aussitôt.
 */
export function WhatsNewLink({ version, seen, active }: { version: string; seen?: string | null; active: boolean }) {
  const [unseen, setUnseen] = useState(false);
  useEffect(() => {
    const sync = () => setUnseen(seen !== version && readSeen() !== version);
    sync();
    window.addEventListener(EVENT, sync);
    return () => window.removeEventListener(EVENT, sync);
  }, [version, seen]);
  return (
    <Link
      href="/nouveautes"
      aria-current={active ? "page" : undefined}
      className={`flex items-center gap-2.5 rounded-lg px-2 py-1.5 text-[13px] transition-colors ${active ? "bg-accent-soft text-fg" : "text-fg/85 hover:bg-surface-2"}`}
    >
      <Sparkles className={`h-4 w-4 shrink-0 ${active ? "text-accent" : ""}`} aria-hidden />
      <span className="flex-1 truncate">Nouveautés</span>
      {unseen ? <span className="rounded-full bg-accent px-1.5 py-0.5 text-[9px] font-semibold text-white" aria-label="Nouvelle mise à jour">v{version}</span> : <span className="text-[9px] text-muted/60">v{version}</span>}
    </Link>
  );
}

export function MarkReleasesSeen({ version }: { version: string }) {
  useEffect(() => {
    try { window.localStorage.setItem(KEY, version); } catch { /* stockage indisponible : la pastille reste affichée */ }
    window.dispatchEvent(new Event(EVENT));
  }, [version]);
  return null;
}
