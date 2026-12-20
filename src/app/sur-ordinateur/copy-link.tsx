"use client";
import { useState } from "react";

/** « Copier le lien » de la page à ouvrir sur ordinateur (rien n'est envoyé : l'adresse va dans le presse-papiers). */
export function CopyLink({ url, className }: { url: string; className: string }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className={className}
      onClick={() => {
        void navigator.clipboard?.writeText(url).then(
          () => setDone(true),
          () => setDone(false),
        );
      }}
    >
      {done ? "Lien copié" : "Copier le lien"}
    </button>
  );
}
