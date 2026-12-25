import type { ReactNode } from "react";
import Link from "next/link";
import { ActiveTabInView } from "@/components/ui/active-tab-in-view";
import { cn } from "@/components/ui/cn";

export interface FilterChip {
  key: string;
  label: string;
  /** Nombre, ou un élément qui le tient à jour (`null` : rien). */
  count?: ReactNode;
  href: string;
}

/**
 * Filtres d'une liste (audit UX lot 2b, UX-06) : des pastilles avec leur nombre, alignées à gauche au-dessus de la liste.
 * Elles ne changent pas de page (les pages du module sont dans la colonne de gauche) : `aria-current="true"`, pas « page ».
 */
export function FilterChips({
  items,
  active,
  label,
  className,
}: {
  items: FilterChip[];
  active: string;
  label: string;
  className?: string;
}) {
  return (
    <nav
      aria-label={label}
      className={cn(
        "-mx-4 mb-4 flex gap-2 overflow-x-auto px-4 py-0.5 [scrollbar-width:none] lg:mx-0 lg:flex-wrap lg:px-0",
        className,
      )}
      data-filter-chips
    >
      <ActiveTabInView active={active} />
      {items.map((t) => {
        const on = active === t.key;
        return (
          <Link
            key={t.key}
            href={t.href}
            aria-current={on ? "true" : undefined}
            className={cn(
              "inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm touch-manipulation lg:h-8",
              on
                ? "border-accent/40 bg-accent-soft font-semibold text-accent"
                : "border-border bg-surface font-medium text-muted hover:bg-surface-2 hover:text-fg",
            )}
          >
            {t.label}
            {t.count != null && (
              <span className={cn("num text-xs font-semibold", on ? "text-accent" : "text-muted")}>{t.count}</span>
            )}
          </Link>
        );
      })}
    </nav>
  );
}
