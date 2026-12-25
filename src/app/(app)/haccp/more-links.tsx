import Link from "next/link";
import type { LucideIcon } from "lucide-react";
import { ChevronDown } from "lucide-react";
import { cn } from "@/components/ui/cn";

export type MoreLink = { href: string; title: string; hint: string; icon: LucideIcon; alert: boolean };

/**
 * Autres contrôles HACCP (HACCP-001, audit v0.410). Ordinateur et tablette : la grille visible. Téléphone : repliée sous
 * un seul bouton, pour que l'accueil tienne en un écran (la tâche du moment, puis les modules). Un contrôle en alerte
 * (rouge) reste visible sur le téléphone même replié.
 */
export function MoreLinks({
  items,
  large = false,
  label = "Autres contrôles",
}: {
  items: MoreLink[];
  large?: boolean;
  label?: string;
}) {
  const urgent = items.filter((l) => l.alert);
  return (
    <>
      <nav
        aria-label={label}
        className={cn(
          "hidden gap-2 sm:grid",
          large ? "grid-cols-2 gap-3 lg:grid-cols-3" : "sm:grid-cols-3 xl:grid-cols-4",
        )}
      >
        {items.map((l) => (
          <Row key={l.href} l={l} large={large} />
        ))}
      </nav>
      <div className="space-y-2 sm:hidden" data-more-phone>
        {urgent.map((l) => (
          <Row key={l.href} l={l} large={large} />
        ))}
        <details className="group rounded-2xl border border-border bg-surface shadow-xs">
          <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-2 px-4 text-sm font-semibold touch-manipulation [&::-webkit-details-marker]:hidden">
            {label}
            <ChevronDown className="h-5 w-5 text-muted transition-transform group-open:rotate-180" aria-hidden />
          </summary>
          <nav aria-label={label} className="grid grid-cols-1 gap-2 px-3 pb-3">
            {items
              .filter((l) => !l.alert)
              .map((l) => (
                <Row key={l.href} l={l} large={large} />
              ))}
          </nav>
        </details>
      </div>
    </>
  );
}

function Row({ l, large }: { l: MoreLink; large: boolean }) {
  return (
    <Link
      href={l.href}
      className={cn(
        "flex min-h-14 items-center gap-3 border px-3 py-3 shadow-xs touch-manipulation hover:bg-surface-2",
        large ? "rounded-2xl px-4" : "rounded-xl",
        l.alert ? "border-danger/40 bg-danger/[0.06]" : "border-border bg-surface",
      )}
    >
      <l.icon
        className={cn("shrink-0", large ? "h-6 w-6" : "h-5 w-5", l.alert ? "text-danger" : "text-accent")}
        aria-hidden
      />
      <span className="min-w-0">
        <span className="block text-sm font-semibold">{l.title}</span>
        <span
          className={cn("line-clamp-2 wrap-anywhere text-xs", l.alert ? "font-semibold text-danger" : "text-muted")}
        >
          {l.hint}
        </span>
      </span>
    </Link>
  );
}
