import Link from "next/link";
import { ArrowLeft, ArrowRight } from "lucide-react";
import { cn } from "./cn";

/**
 * Pagination « ← Précédent · 1 / 3 · Suivant → », même présentation que Commander.
 * `href(n)` construit le lien de la page n (la page 1 doit garder une URL propre).
 */
export function Pager({ page, pages, href, label = "Pages", className }: { page: number; pages: number; href: (n: number) => string; label?: string; className?: string }) {
  if (pages <= 1) return null;
  const btn = "inline-flex h-12 min-w-32 items-center justify-center gap-2 rounded-2xl border px-4 text-[15px] font-semibold";
  return (
    <nav aria-label={label} className={cn("flex items-center justify-between gap-3", className)} data-pager>
      {page > 1
        ? <Link href={href(page - 1)} rel="prev" className={cn(btn, "border-border bg-surface text-fg shadow-xs hover:border-accent")}><ArrowLeft className="h-5 w-5" aria-hidden />Précédent</Link>
        : <span aria-disabled="true" className={cn(btn, "border-border/60 bg-surface/60 text-muted")}><ArrowLeft className="h-5 w-5" aria-hidden />Précédent</span>}
      <span className="text-[15px] font-semibold tabular-nums text-fg" aria-current="page">{page} / {pages}</span>
      {page < pages
        ? <Link href={href(page + 1)} rel="next" className={cn(btn, "border-border bg-surface text-fg shadow-xs hover:border-accent")}>Suivant<ArrowRight className="h-5 w-5" aria-hidden /></Link>
        : <span aria-disabled="true" className={cn(btn, "border-border/60 bg-surface/60 text-muted")}>Suivant<ArrowRight className="h-5 w-5" aria-hidden /></span>}
    </nav>
  );
}
