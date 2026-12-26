"use client";
import { copyText } from "@/components/ui/copy-text";
import { useEffect, useState } from "react";

/** Petit bouton « Copier » (rien n'est envoyé : la valeur est mise dans le presse-papiers). */
export function CopyButton({ text, label = "Copier" }: { text: string; label?: string }) {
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
        className="inline-flex h-11 shrink-0 items-center rounded-lg border border-border px-2 text-xs hover:border-accent lg:h-7"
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
