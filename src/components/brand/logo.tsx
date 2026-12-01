/**
 * Emblème ALTAIR v3 — aigle en vol portant une étoile à quatre branches
 * (Altaïr, étoile de la constellation de l'Aigle). Dessin original, vectoriel.
 * Couleurs pilotées par les jetons CSS (--logo-wing, --logo-body, --logo-star).
 */
export function AltairMark({ className = "h-8 w-8", title = "ALTAIR" }: { className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} role="img" aria-label={title} fill="none">
      <path d="M30.2 39.5 C20 38.5 7 28 4 8 C10 20 19 26 26.5 27.5 C29.5 28.5 30.8 32.5 30.2 39.5 Z" fill="var(--logo-wing)" />
      <path d="M33.8 39.5 C44 38.5 57 28 60 8 C54 20 45 26 37.5 27.5 C34.5 28.5 33.2 32.5 33.8 39.5 Z" fill="var(--logo-wing)" />
      <path d="M29.6 43.5 C22 45 13 41 8.5 31 C14 37.5 22 40 29.8 40.6 Z" fill="var(--logo-wing)" opacity="0.55" />
      <path d="M34.4 43.5 C42 45 51 41 55.5 31 C50 37.5 42 40 34.2 40.6 Z" fill="var(--logo-wing)" opacity="0.55" />
      <path d="M32 27.5 C35.4 32 35.6 41 32 55 C28.4 41 28.6 32 32 27.5 Z" fill="var(--logo-body)" />
      <path d="M32 4.5 Q33 13 41 14 Q33 15 32 23.5 Q31 15 23 14 Q31 13 32 4.5 Z" fill="var(--logo-star)" />
    </svg>
  );
}

export function AltairWordmark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <AltairMark className="h-8 w-8 shrink-0" />
      {!compact && (
        <span className="nav-label flex flex-col leading-none">
          <span className="font-display text-[15px] font-bold tracking-[0.3em] text-fg">ALTAIR</span>
          <span className="mt-1 text-[9px] font-medium tracking-[0.22em] text-silver">RESTAURANT OS</span>
        </span>
      )}
    </span>
  );
}
