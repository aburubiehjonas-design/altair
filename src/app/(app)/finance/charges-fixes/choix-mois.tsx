/** Charges fixes : choix du mois et de l'établissement. */
import Link from "next/link";
import { monthLabel, shiftMonth } from "@/lib/finance";
import { Select, buttonClass } from "@/components/ui/primitives";

export function ChoixMois({
  month,
  e,
  establishments,
}: {
  month: string;
  e: string;
  establishments: { id: string; name: string }[];
}) {
  const href = (m: string) => `/finance/charges-fixes?mois=${m}${e !== "all" ? `&e=${e}` : ""}`;
  return (
    <nav className="mb-4 flex flex-wrap items-center gap-2" aria-label="Choisir le mois">
      <Link href={href(shiftMonth(month, -1))} className={buttonClass("secondary", "sm")} aria-label="Mois précédent">
        ‹
      </Link>
      <span className="min-w-36 text-center font-semibold capitalize" data-month={month}>
        {monthLabel(month)}
      </span>
      <Link href={href(shiftMonth(month, 1))} className={buttonClass("secondary", "sm")} aria-label="Mois suivant">
        ›
      </Link>
      {establishments.length > 1 && (
        <form method="get" className="ml-auto flex items-center gap-2">
          <input type="hidden" name="mois" value={month} />
          <Select name="e" defaultValue={e} aria-label="Établissement" className="h-8 text-sm">
            <option value="all">Tous les établissements</option>
            {establishments.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
          <button className={buttonClass("ghost", "sm")}>Voir</button>
        </form>
      )}
    </nav>
  );
}
