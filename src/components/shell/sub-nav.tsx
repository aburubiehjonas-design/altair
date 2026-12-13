"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/** Onglets d'un module. `match` : préfixes supplémentaires qui activent l'onglet ; `exclude` : préfixes qui ne l'activent jamais. */
/** `phoneHiddenAt` : pages où les onglets sont masqués sur téléphone (accueil d'un module déjà pensé pour le doigt). */
export function SubNav({ items, label, phoneHiddenAt = [] }: { items: { href: string; label: string; match?: string[]; exclude?: string[]; exact?: boolean }[]; label: string; phoneHiddenAt?: string[] }) {
  const path = usePathname();
  const nav = useRef<HTMLElement>(null);
  const active = (i: (typeof items)[number]) => !(i.exclude ?? []).some((x) => path.startsWith(x))
    && ((i.exact ? path === i.href : path === i.href || path.startsWith(i.href + "/")) || (i.match ?? []).some((m) => path.startsWith(m)));
  // Bande plus large que l'écran : l'onglet actif est amené au centre (sans faire défiler la page).
  useEffect(() => {
    const el = nav.current;
    const current = el?.querySelector<HTMLElement>("[aria-current='page']");
    if (el && current && el.scrollWidth > el.clientWidth) el.scrollLeft = current.offsetLeft - (el.clientWidth - current.offsetWidth) / 2;
  }, [path]);
  return (
    // Téléphone (v0.365) : pastilles arrondies qui défilent au doigt, l'active en couleur ; ordinateur : onglets soulignés.
    <div className={`print:hidden ${phoneHiddenAt.includes(path) ? "hidden sm:block" : ""} relative -mx-4 mb-5 px-4 sm:mx-0 sm:mb-7 sm:border-b sm:border-border sm:px-0`}>
      <nav ref={nav} aria-label={label} className="flex gap-1.5 overflow-x-auto py-0.5 [mask-image:linear-gradient(90deg,#000_calc(100%-2rem),transparent)] [scrollbar-width:none] after:w-8 after:shrink-0 after:content-[''] sm:-mb-px sm:gap-1 sm:py-0">
        {items.map((i) => (
          <Link key={i.href} href={i.href} aria-current={active(i) ? "page" : undefined}
            className={`inline-flex min-h-11 shrink-0 items-center whitespace-nowrap rounded-full sm:min-h-0 px-3.5 py-2 text-[13px] touch-manipulation sm:rounded-none sm:rounded-t-lg sm:border-b-2 sm:px-3 sm:py-2.5 sm:text-sm ${active(i) ? "bg-accent font-semibold text-white sm:border-accent sm:bg-transparent sm:text-fg" : "bg-surface font-medium text-fg/75 ring-1 ring-border sm:border-transparent sm:bg-transparent sm:text-muted sm:ring-0 sm:hover:bg-surface-2/60 sm:hover:text-fg"}`}>
            {i.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
