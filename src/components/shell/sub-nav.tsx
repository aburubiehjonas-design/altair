"use client";
import Link from "next/link";
import { usePathname } from "next/navigation";

/** Onglets d'un module. `match` : préfixes supplémentaires qui activent l'onglet ; `exclude` : préfixes qui ne l'activent jamais. */
export function SubNav({ items, label }: { items: { href: string; label: string; match?: string[]; exclude?: string[]; exact?: boolean }[]; label: string }) {
  const path = usePathname();
  const active = (i: (typeof items)[number]) => !(i.exclude ?? []).some((x) => path.startsWith(x))
    && ((i.exact ? path === i.href : path === i.href || path.startsWith(i.href + "/")) || (i.match ?? []).some((m) => path.startsWith(m)));
  return (
    <nav aria-label={label} className="print:hidden mb-6 flex gap-1 overflow-x-auto border-b border-border">
      {items.map((i) => (
        <Link key={i.href} href={i.href} aria-current={active(i) ? "page" : undefined}
          className={`-mb-px whitespace-nowrap border-b-2 px-3 py-2 text-sm ${active(i) ? "border-accent font-medium text-fg" : "border-transparent text-muted hover:text-fg"}`}>
          {i.label}
        </Link>
      ))}
    </nav>
  );
}
