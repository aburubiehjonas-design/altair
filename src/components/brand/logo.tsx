/** L'aigle et son étoile, partagés par le site et les icônes de l'application. */
export function AltairMark({ className = "h-8 w-8", title = "Altaïr" }: { className?: string; title?: string }) {
  return (
    <img src="/brand/altair-mark.svg" width={96} height={96} alt={title}
      className={`rounded-[24%] bg-[var(--logo-surface)] object-contain ${className}`} />
  );
}

export function AltairWordmark({ compact = false }: { compact?: boolean }) {
  return (
    <span className="flex items-center gap-2.5">
      <AltairMark className="h-8 w-8 shrink-0" title={compact ? "Altaïr" : ""} />
      {!compact && (
        <span className="nav-label flex flex-col leading-none">
          <span className="font-display text-[15px] font-bold tracking-[0.26em] text-fg">ALTAÏR</span>
          <span className="mt-1 text-[9px] font-medium tracking-[0.22em] text-silver">RESTAURANT OS</span>
        </span>
      )}
    </span>
  );
}
