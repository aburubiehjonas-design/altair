"use client";

import { useState } from "react";

/**
 * Longue liste au téléphone (audit design D-06, v0.754) : sous 640 px, seules les 20 premières lignes s'affichent, puis un
 * bouton « Afficher les N suivantes » montre le reste. Rien n'est retiré : à partir de 640 px tout est visible et le bouton
 * disparaît. Les lignes visées sont les enfants directs d'une liste (<li>) ou d'un corps de tableau (<tr>) placés dans le
 * bloc. Règles dans globals.css ([data-phone-more]).
 */
export function PhoneMore({ count, children }: { count: number; children: React.ReactNode }) {
  const [open, setOpen] = useState(false);
  const rest = count - PHONE_MORE_STEP;
  return (
    <div data-phone-more={open || rest <= 0 ? "open" : "closed"}>
      {children}
      {rest > 0 && !open && (
        <button
          type="button"
          onClick={() => setOpen(true)}
          className="flex min-h-12 w-full items-center justify-center border-t border-border px-4 text-sm font-semibold text-accent touch-manipulation sm:hidden"
        >
          Afficher {rest > 1 ? `les ${rest} suivantes` : "la suivante"}
        </button>
      )}
    </div>
  );
}

/** Nombre de lignes montrées d'abord au téléphone (doit rester égal au n+21 de globals.css). */
export const PHONE_MORE_STEP = 20;
