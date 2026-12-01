/**
 * Emblème ALTAIR — aigle aux ailes déployées, original, vectoriel.
 * Couleurs pilotées par les jetons CSS (--logo-*) pour s'adapter aux thèmes.
 */
export function AltairMark({ className = "h-8 w-8", title = "ALTAIR" }: { className?: string; title?: string }) {
  return (
    <svg viewBox="0 0 64 64" className={className} role="img" aria-label={title} fill="none">
      <defs>
        <linearGradient id="altair-wl" x1="0" y1="0" x2="0.4" y2="1">
          <stop offset="0" stopColor="var(--logo-wing-1)" />
          <stop offset="0.6" stopColor="var(--logo-wing-2)" />
          <stop offset="1" stopColor="var(--logo-wing-3)" />
        </linearGradient>
        <linearGradient id="altair-wr" x1="1" y1="0" x2="0.6" y2="1">
          <stop offset="0" stopColor="var(--logo-wing-1)" />
          <stop offset="0.6" stopColor="var(--logo-wing-2)" />
          <stop offset="1" stopColor="var(--logo-wing-3)" />
        </linearGradient>
        <linearGradient id="altair-b" x1="0.5" y1="0" x2="0.5" y2="1">
          <stop offset="0" stopColor="#4C8DFF" />
          <stop offset="1" stopColor="#1A3FB8" />
        </linearGradient>
      </defs>
      <path d="M28 27 L3 7 L8.5 16.5 L1.5 17 L9.5 24 L3 26.5 L13 30.5 L8 34.5 L20 35.5 L28 33.5 Z" fill="url(#altair-wl)" />
      <path d="M36 27 L61 7 L55.5 16.5 L62.5 17 L54.5 24 L61 26.5 L51 30.5 L56 34.5 L44 35.5 L36 33.5 Z" fill="url(#altair-wr)" />
      <path d="M29.2 20 L34.8 20 L37.5 28 L35.5 41 L32 46 L28.5 41 L26.5 28 Z" fill="url(#altair-b)" />
      <path d="M29.4 20.5 L29 15 L31.2 11.2 L34.6 10.6 L38.6 13 L37.4 15.6 L35.4 14.6 L34.8 17 L34.8 20.5 Z" fill="var(--logo-head)" />
      <path d="M34.6 10.6 L38.6 13 L37.4 15.6 L35.4 14.6 Z" fill="#2F7BFF" />
      <circle cx="32.6" cy="13.4" r="0.9" fill="var(--bg)" />
      <path d="M29.5 44 L27 54 L32 49.5 L37 54 L34.5 44 L32 46 Z" fill="url(#altair-b)" opacity="0.9" />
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
