"use client";
import Link from "next/link";
import { useEffect, useState } from "react";
import { Sparkles } from "lucide-react";

const KEY = "altair.nouveautes.vues";
const EVENT = "altair:nouveautes-vues";

function readSeen(): string | null {
  try {
    return window.localStorage.getItem(KEY);
  } catch {
    return null;
  }
}

/**
 * Lien « Nouveautés » de la barre latérale, avec une pastille tant que la dernière version n'a pas été consultée.
 * `seen` vient du compte (suit la personne d'un appareil à l'autre) ; le navigateur sert seulement à masquer la pastille aussitôt.
 */
export function WhatsNewLink({
  version,
  seen,
  active,
  className,
  tile,
}: {
  version: string;
  seen?: string | null;
  active: boolean;
  className?: string;
  tile?: string;
}) {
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
      title={`Nouveautés · version ${version}`}
      className={className}
    >
      <span className={tile}>
        <Sparkles className={`h-4 w-4 shrink-0 ${active || unseen ? "text-aube" : ""}`} aria-hidden />
      </span>
      <span className="nav-label flex-1 truncate">Nouveautés</span>
      {/* Une pastille seulement quand il y a du nouveau, le numéro dans l'infobulle : sinon « Nouveautés » était coupé (AD-20). */}
      {unseen && (
        <span
          className="nav-extra h-2 w-2 shrink-0 rounded-full bg-accent"
          role="img"
          aria-label={`Nouvelle mise à jour : version ${version}`}
        />
      )}
    </Link>
  );
}

export function MarkReleasesSeen({ version }: { version: string }) {
  useEffect(() => {
    try {
      window.localStorage.setItem(KEY, version);
    } catch {
      /* stockage indisponible : la pastille reste affichée */
    }
    window.dispatchEvent(new Event(EVENT));
  }, [version]);
  return null;
}
