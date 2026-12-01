"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";

/** Onglets d'un module. `match` : préfixes supplémentaires qui activent l'onglet ; `exclude` : préfixes qui ne l'activent jamais. */
export function SubNav({ items, label }: { items: { href: string; label: string; match?: string[]; exclude?: string[]; exact?: boolean }[]; label: string }) {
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
    <div className="print:hidden relative mb-7 border-b border-border">
      <nav ref={nav} aria-label={label} className="-mb-px flex gap-1 overflow-x-auto [mask-image:linear-gradient(90deg,#000_calc(100%-2rem),transparent)] [scrollbar-width:none] after:w-8 after:shrink-0 after:content-['']">
        {items.map((i) => (
          <Link key={i.href} href={i.href} aria-current={active(i) ? "page" : undefined}
            className={`whitespace-nowrap rounded-t-lg border-b-2 px-3 py-2.5 text-sm ${active(i) ? "border-accent font-semibold text-fg" : "border-transparent font-medium text-muted hover:bg-surface-2/60 hover:text-fg"}`}>
            {i.label}
          </Link>
        ))}
      </nav>
    </div>
  );
}
