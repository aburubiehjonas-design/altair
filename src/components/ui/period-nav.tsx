import Link from "next/link";
import { ChevronLeft, ChevronRight } from "lucide-react";
import type { ReactNode } from "react";

const arrow =
  "grid h-10 w-10 shrink-0 place-items-center rounded-btn border border-border bg-surface text-fg shadow-xs hover:border-border-strong hover:bg-surface-2";

/** Période précédente, période affichée, période suivante : une seule ligne à toute largeur, téléphone compris (C02-159). */
export function PeriodNav({
  prev,
  next,
  unit,
  children,
}: {
  prev: string;
  next: string;
  unit: "semaine" | "mois";
  children: ReactNode;
}) {
  const suffix = unit === "semaine" ? "e" : "";
  const name = unit === "semaine" ? "Semaine" : "Mois";
  return (
    <div className="flex items-center gap-2" data-period-nav>
      <Link href={prev} className={arrow} aria-label={`${name} précédent${suffix}`}>
        <ChevronLeft className="h-4 w-4" aria-hidden />
      </Link>
      <div className="min-w-0 flex-1 text-center text-sm font-semibold text-fg sm:min-w-64 sm:flex-none">
        {children}
      </div>
      <Link href={next} className={arrow} aria-label={`${name} suivant${suffix}`}>
        <ChevronRight className="h-4 w-4" aria-hidden />
      </Link>
    </div>
  );
}
