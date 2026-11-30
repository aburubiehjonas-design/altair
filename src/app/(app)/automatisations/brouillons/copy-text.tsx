"use client";
import { useState } from "react";

/** Bouton « Copier » d'un texte à envoyer soi-même (aucun envoi par ALTAIR). */
export function CopyText({ text }: { text: string }) {
  const [done, setDone] = useState(false);
  return (
    <button type="button" className="inline-flex h-11 items-center rounded-xl border border-border px-3 text-sm hover:border-accent lg:h-9"
      onClick={() => { void navigator.clipboard?.writeText(text).then(() => setDone(true)); }}>{done ? "Copié" : "Copier le texte"}</button>
  );
}
