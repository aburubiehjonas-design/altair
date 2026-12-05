import Link from "next/link";
import { cn } from "@/components/ui/cn";

/** Onglets d'état avec leur nombre (Toutes 12 · Brouillons 1 · À recevoir 4…), soulignés quand actifs, défilables au téléphone. */
export function StatusTabs({ items, active, label }: { items: { key: string; label: string; count?: number | null; href: string }[]; active: string; label: string }) {
  return (
    <nav aria-label={label} className="-mx-1 mb-4 flex gap-1 overflow-x-auto border-b border-border" data-status-tabs>
      {items.map((t) => (
        <Link key={t.key} href={t.href} aria-current={active === t.key ? "page" : undefined}
          className={cn("-mb-px flex h-12 shrink-0 items-center gap-2 border-b-2 px-3 text-base font-medium touch-manipulation",
            active === t.key ? "border-accent font-semibold text-fg" : "border-transparent text-muted hover:text-fg")}>
          {t.label}{t.count != null && <span className={cn("num text-sm", active === t.key ? "text-accent" : "text-muted")}>{t.count}</span>}
        </Link>
      ))}
    </nav>
  );
}
