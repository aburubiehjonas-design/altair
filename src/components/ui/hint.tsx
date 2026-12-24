"use client";
import { useEffect, useId, useRef, useState } from "react";
import { RULE_HELP, type RuleCode } from "@/lib/help/rules";
import { placerVolet } from "@/lib/web/volets-flottants";

/**
 * Bulle « ? » (AUTONOMIE-005, v0.412) : une phrase et sa source officielle, au clic ou au toucher, à côté de la règle.
 * Pastille de 24 px (minimum WCAG 2.5.8), zone de toucher de 44 px autour (UX-12/16 : data-touch-halo, pseudo-élément).
 * Se ferme au second clic, avec Échap ou en touchant ailleurs. Remplace les longs paragraphes d'explication.
 */
export function Hint({
  rule,
  text,
  className,
}: ({ rule: RuleCode; text?: never } | { text: string; rule?: never }) & { className?: string }) {
  const r: { text: string; source?: { label: string; url: string } } = rule ? RULE_HELP[rule] : { text: text! };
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
    <span ref={ref} className={`relative inline-flex align-middle ${className ?? ""}`} data-hint={rule ?? "texte"}>
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        aria-label={rule ? "Comprendre la règle" : "Plus d'informations"}
        onClick={() => setOpen((v) => !v)}
        data-touch-halo
        className="relative inline-flex h-6 w-6 after:absolute after:-inset-2.5 after:content-[''] items-center justify-center rounded-full border border-border bg-surface text-xs font-bold text-muted hover:border-accent hover:text-accent"
      >
        ?
      </button>
      {open && (
        <span
          id={id}
          ref={placerVolet}
          role="tooltip"
          className="absolute left-0 top-6 z-30 w-64 max-w-[80vw] rounded-xl border border-border bg-surface p-3 text-left text-xs font-normal leading-snug text-fg shadow-float"
        >
          {r.text}
          {r.source && (
            <a
              href={r.source.url}
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1 block text-accent underline"
            >
              {r.source.label}
            </a>
          )}
        </span>
      )}
    </span>
  );
}
