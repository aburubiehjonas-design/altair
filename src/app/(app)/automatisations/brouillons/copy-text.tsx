"use client";
import { useState } from "react";

/** Bouton « Copier » d'un texte à envoyer soi-même (aucun envoi par ALTAIR). */
export function CopyText({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="inline-flex h-11 items-center rounded-btn border border-border bg-surface px-3 text-sm font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 lg:h-9"
      onClick={() => {
        void navigator.clipboard?.writeText(text).then(() => setDone(true));
      }}
    >
      {done ? "Copié" : "Copier le texte"}
    </button>
  );
}
