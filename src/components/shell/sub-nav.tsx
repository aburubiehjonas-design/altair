"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

/** Onglets d'un module. `match` : préfixes supplémentaires qui activent l'onglet ; `exclude` : préfixes qui ne l'activent jamais. */
export function SubNav({ items, label }: { items: { href: string; label: string; match?: string[]; exclude?: string[]; exact?: boolean }[]; label: string }) {
  const path = usePathname();
  const active = (i: (typeof items)[number]) => !(i.exclude ?? []).some((x) => path.startsWith(x))
    && ((i.exact ? path === i.href : path === i.href || path.startsWith(i.href + "/")) || (i.match ?? []).some((m) => path.startsWith(m)));
  return (
    <nav aria-label={label} className="print:hidden mb-7 flex gap-1 overflow-x-auto border-b border-border [scrollbar-width:none]">
      {items.map((i) => (
        <Link key={i.href} href={i.href} aria-current={active(i) ? "page" : undefined}
          className={`-mb-px whitespace-nowrap rounded-t-lg border-b-2 px-3 py-2.5 text-sm ${active(i) ? "border-accent font-semibold text-fg" : "border-transparent font-medium text-muted hover:bg-surface-2/60 hover:text-fg"}`}>
          {i.label}
        </Link>
      ))}
    </nav>
  );
}
