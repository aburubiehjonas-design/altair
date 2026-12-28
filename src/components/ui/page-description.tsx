"use client";

import { useEffect, useRef, useState, type ReactNode } from "react";

/**
 * Phrase d'explication d'une page : deux lignes au plus sur téléphone. Si elle est plus longue, « Lire la suite » la
 * déplie : coupée sans recours, elle cachait des consignes utiles, par exemple sur les dates limites (C03-160).
 * Le bouton n'arrive qu'une fois la phrase mesurée : posé au bout de la deuxième ligne, il ne pousse pas la page vers le
 * bas (audit 360°, chantier 10, tour 18 : 44 points de saut à chaque ouverture, et un retour en arrière décalé).
 */
/** `card` : posé dans une carte, dont il prend le fond. */
export function PageDescription({ children, card }: { children: ReactNode; card?: boolean }) {
  const ref = useRef<HTMLParagraphElement>(null);
  const [cut, setCut] = useState(false);
  const [open, setOpen] = useState(false);
  useEffect(() => {
    const el = ref.current;
    if (!el || open) return;
    const watch = new ResizeObserver(() => setCut(el.clientHeight > 0 && el.scrollHeight > el.clientHeight + 2));
    watch.observe(el);
    return () => watch.disconnect();
  }, [open]);
  return (
    <div className="relative mt-1 max-w-3xl">
      <p
        ref={ref}
        data-page-desc
        data-ouvert={open || undefined}
        className={`text-sm leading-snug text-muted ${open ? "" : "line-clamp-2 sm:line-clamp-none"}`}
      >
        {children}
      </p>
      {(cut || open) && (
        <button
          type="button"
          data-touch-halo
          aria-expanded={open}
          onClick={() => setOpen(!open)}
          // Le lien garde la hauteur d'une ligne ; la zone à toucher (44 points) déborde autour, sans prendre de place.
          className={`text-sm font-medium leading-snug text-accent sm:hidden after:absolute after:-inset-x-2 after:-inset-y-3 ${
            open ? "relative" : `absolute bottom-0 right-0 pl-1 ${card ? "bg-surface" : "bg-canvas"}`
          }`}
        >
          {!open && (
            <span aria-hidden className="pr-1 font-normal text-muted">
              …
            </span>
          )}
          <span className="underline">{open ? "Réduire" : "Lire la suite"}</span>
        </button>
      )}
    </div>
  );
}
