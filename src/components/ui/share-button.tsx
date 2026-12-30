"use client";
import { useSyncExternalStore } from "react";

const rien = () => () => {};
const partagePossible = () => typeof navigator !== "undefined" && typeof navigator.share === "function";

/**
 * Feuille de partage du téléphone (Messages, WhatsApp, e-mail…) pour un lien qui n'est affiché qu'une fois (appli HACCP,
 * tour 32). Absent là où l'appareil ne sait pas partager : « Copier » reste à côté.
 */
export function ShareButton({
  url,
  text,
  className = "h-9 rounded-md bg-accent px-3 font-semibold text-white hover:bg-accent-strong",
  children = "Partager",
}: {
  url?: string;
  text?: string;
  className?: string;
  children?: React.ReactNode;
}) {
  const possible = useSyncExternalStore(rien, partagePossible, () => false);
  if (!possible) return null;
  return (
    <button
      type="button"
      className={className}
      // Feuille fermée sans rien envoyer : le navigateur le signale comme une erreur, ce n'en est pas une.
      onClick={() => void navigator.share({ url, text }).catch(() => {})}
    >
      {children}
    </button>
  );
}
