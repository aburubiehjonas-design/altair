import Link from "next/link";
import { ArrowLeft, ArrowRight, List } from "lucide-react";
import { cn } from "./cn";
import { nombre } from "@/lib/format/nombre";

/** Lien « Tout afficher » / « Par pages » placé à côté des pages (v0.315, demande du porteur du 10/12/2026). */
export type ShowAll = { href: string; active: boolean; pagedHref: string };

export const showAllClass =
  "inline-flex h-12 items-center justify-center gap-2 rounded-2xl border border-border bg-surface px-4 text-body font-semibold text-accent shadow-xs hover:border-accent";

export function ShowAllLink({ all, className }: { all: ShowAll; className?: string }) {
  return (
    <Link
      href={all.active ? all.pagedHref : all.href}
      className={cn(showAllClass, className)}
      data-show-all={all.active ? "on" : "off"}
    >
      <List className="h-5 w-5" aria-hidden />
      {all.active ? "Par pages" : "Tout afficher"}
    </Link>
  );
}

/**
 * Pagination « ← Précédent · 1 / 3 · Suivant → », même présentation que Commander, avec « Tout afficher » quand `all` est donné.
 * `href(n)` construit le lien de la page n (la page 1 doit garder une URL propre).
 */
export function Pager({
  page,
  pages,
  href,
  label = "Pages",
  className,
  all,
}: {
  page: number;
  pages: number;
  href: (n: number) => string;
  label?: string;
  className?: string;
  all?: ShowAll;
}) {
  if (all?.active)
    return (
      <nav aria-label={label} className={cn("flex items-center justify-center gap-3", className)} data-pager>
        <ShowAllLink all={all} />
      </nav>
    );
  if (pages <= 1) return null;
  const btn =
    "inline-flex h-12 min-w-32 items-center justify-center gap-2 rounded-2xl border px-4 text-body font-semibold";
  return (
    <nav aria-label={label} className={cn("flex flex-wrap items-center justify-between gap-3", className)} data-pager>
      {page > 1 ? (
        <Link
          href={href(page - 1)}
          rel="prev"
          className={cn(btn, "border-border bg-surface text-fg shadow-xs hover:border-accent")}
        >
          <ArrowLeft className="h-5 w-5" aria-hidden />
          Précédent
        </Link>
      ) : (
        <span aria-disabled="true" className={cn(btn, "border-border/60 bg-surface/60 text-muted")}>
          <ArrowLeft className="h-5 w-5" aria-hidden />
          Précédent
        </span>
      )}
      <span className="text-body font-semibold tabular-nums text-fg" aria-current="page">
        {nombre(page)} / {nombre(pages)}
      </span>
      {all && (
        // Téléphone : « Suivant » passait seul à la ligne ; c'est « Tout afficher » qui va dessous (C04-209).
        <span className="flex justify-center max-sm:order-last max-sm:basis-full">
          <ShowAllLink all={all} />
        </span>
      )}
      {page < pages ? (
        <Link
          href={href(page + 1)}
          rel="next"
          className={cn(btn, "border-border bg-surface text-fg shadow-xs hover:border-accent")}
        >
          Suivant
          <ArrowRight className="h-5 w-5" aria-hidden />
        </Link>
      ) : (
        <span aria-disabled="true" className={cn(btn, "border-border/60 bg-surface/60 text-muted")}>
          Suivant
          <ArrowRight className="h-5 w-5" aria-hidden />
        </span>
      )}
    </nav>
  );
}
