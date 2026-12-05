"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";
import { useEffect, useRef } from "react";
import { activeEntry, type NavCategory } from "@/lib/shell/categories";
import { NavIcon, toneStyle } from "./sidebar";

/**
 * Catégories en haut de l'écran (design v4) : un clic ouvre la première page de la catégorie, dont les pages
 * s'affichent dans la colonne de gauche. Sur téléphone la bande défile et la catégorie active est amenée au centre.
 */
export function CategoryBar({ categories }: { categories: readonly NavCategory[] }) {
  const path = usePathname();
  const active = activeEntry(path, categories)?.category ?? null;
  const nav = useRef<HTMLElement>(null);
  useEffect(() => {
    const el = nav.current;
    const cur = el?.querySelector<HTMLElement>("[aria-current='page']");
    if (el && cur && el.scrollWidth > el.clientWidth) el.scrollLeft = cur.offsetLeft - (el.clientWidth - cur.offsetWidth) / 2;
  }, [path]);
  if (categories.length < 2) return null;
  return (
    <nav ref={nav} aria-label="Catégories" className="flex min-w-0 flex-1 items-center gap-1 overflow-x-auto [mask-image:linear-gradient(90deg,transparent,#000_1rem,#000_calc(100%-1.5rem),transparent)] [scrollbar-width:none] lg:[mask-image:none]">
      {categories.map((c) => {
        const on = c.code === active;
        return (
          <Link key={c.code} href={c.href} aria-current={on ? "page" : undefined} style={toneStyle(c.code)} data-category={c.code}
            className={`flex h-10 shrink-0 items-center gap-2 rounded-full px-3.5 font-display text-[14px] ${on ? "bg-surface font-semibold text-fg shadow-xs" : "font-medium text-muted hover:bg-surface/70 hover:text-fg"}`}>
            <span className={`grid h-6 w-6 place-items-center rounded-full ${on ? "bg-[var(--tone-soft)] text-[var(--tone)]" : "text-[var(--tone)]"}`}><NavIcon name={c.icon} className="h-3.5 w-3.5" /></span>
            {c.label}
          </Link>
        );
      })}
    </nav>
  );
}
