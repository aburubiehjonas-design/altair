"use client";
import { copyText } from "@/components/ui/copy-text";
import { useEffect, useState } from "react";

/** Petit bouton « Copier » ; `haut` : même hauteur que le bouton d'à côté (rien n'est envoyé : la valeur est mise dans le presse-papiers). */
export function CopyButton({ text, label = "Copier", haut }: { text: string; label?: string; haut?: boolean }) {
  const [done, setDone] = useState(false);
  // « Copié » s'efface : une seconde copie se voit et s'entend comme la première.
  useEffect(() => {
    if (!done) return;
    const t = setTimeout(() => setDone(false), 3000);
    return () => clearTimeout(t);
  }, [done]);
  return (
    <>
      <button
        type="button"
        aria-label={`${label} : ${text.slice(0, 40)}`}
        className={`inline-flex h-11 shrink-0 items-center rounded-lg border border-border hover:border-accent ${haut ? "px-3 text-sm font-medium lg:h-9" : "px-2 text-xs lg:h-7"}`}
        onClick={() => {
          void copyText(text, null).then(setDone);
        }}
      >
        {done ? "Copié" : label}
      </button>
      <span role="status" className="sr-only">
        {done ? "Copié" : ""}
      </span>
    </>
  );
}
