"use client";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { placerVolet } from "@/lib/web/volets-flottants";

/** Ramène la bulle dans l'écran, et au-dessus de la barre du bas au téléphone (elle en cachait la fin). */
const poser = (bulle: HTMLElement | null) => {
  placerVolet(bulle);
  bulle?.scrollIntoView({ block: "nearest" });
};

/**
 * Bulle « ? » : une phrase au clic ou au toucher. Pastille de 24 px (minimum WCAG 2.5.8), zone de toucher de 44 px autour
 * (UX-12/16 : data-touch-halo, pseudo-élément). Se ferme au second clic, avec Échap ou en touchant ailleurs.
 * Séparée de `Hint` pour que les pages sans règle officielle ne chargent pas leurs textes.
 */
export function Bulle({
  name = "Plus d'informations",
  repere = "texte",
  className,
  children,
}: {
  name?: string;
  repere?: string;
  className?: string | undefined;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const id = useId();
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (!open) return;
    const close = (e: Event) => {
      if (e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener("pointerdown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("pointerdown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  return (
    <span ref={ref} className={`relative inline-flex align-middle ${className ?? ""}`} data-hint={repere}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        aria-label={name}
        onClick={() => setOpen((v) => !v)}
        data-touch-halo
        className="relative inline-flex h-6 w-6 after:absolute after:-inset-2.5 after:content-[''] items-center justify-center rounded-full border border-border bg-surface text-xs font-bold text-muted hover:border-accent hover:text-accent"
      >
        ?
      </button>
      {open && (
        <span
          id={id}
          ref={poser}
          role="tooltip"
          className="scroll-mb-24 md:scroll-mb-4 absolute left-0 top-6 z-30 w-64 max-w-[80vw] rounded-xl border border-border bg-surface p-3 text-left text-xs font-normal leading-snug text-fg shadow-float"
        >
          {children}
        </span>
      )}
    </span>
  );
}
