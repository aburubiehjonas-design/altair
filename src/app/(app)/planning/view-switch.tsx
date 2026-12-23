import Link from "next/link";
import { cn } from "@/components/ui/cn";

type Vue = "semaine" | "jour" | "mois" | "heures";
export const segClass = (on: boolean) =>
  cn(
    "inline-flex items-center justify-center rounded-lg px-3 py-1",
    on ? "bg-surface-3 font-semibold text-fg" : "text-muted hover:bg-surface-2 hover:text-fg",
  );

/** Semaine, Jour, Mois. Au téléphone : Jour et Mois (la grille de la semaine ne tient pas sur un petit écran). */
export function ViewSwitch({ base, monday, jour, vue }: { base: string; monday: string; jour: string; vue: Vue }) {
  const items: { code: Vue; label: string; href: string; phone: boolean }[] = [
    { code: "semaine", label: "Semaine", href: `${base}&semaine=${monday}`, phone: false },
    { code: "jour", label: "Jour", href: `${base}&semaine=${monday}&vue=jour&jour=${jour}`, phone: true },
    { code: "mois", label: "Mois", href: `${base}&vue=mois&mois=${jour.slice(0, 7)}`, phone: true },
  ];
  return (
    <nav
      aria-label="Affichage du planning"
      className="flex gap-1 rounded-btn border border-border bg-surface p-0.5 text-meta shadow-xs"
      data-view-switch
    >
      {items.map((i) => (
        <Link
          key={i.code}
          href={i.href}
          aria-current={vue === i.code ? "page" : undefined}
          className={cn(segClass(vue === i.code), !i.phone && "max-sm:hidden")}
        >
          {i.label}
        </Link>
      ))}
      {vue === "heures" && (
        <span aria-current="page" className={segClass(true)}>
          Heures et budget
        </span>
      )}
    </nav>
  );
}
