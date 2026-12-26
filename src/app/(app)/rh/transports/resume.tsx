/** Navigo et transports : mois affiché et totaux. */
import { deMois } from "@/lib/home/dates";
import { ChevronLeft, ChevronRight } from "lucide-react";
import Link from "next/link";
import { addMonths, monthName } from "@/lib/team/transport";
import "@/components/ui/phone-cards.css";
import { Badge } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { btn, euros, type Adresse, type Mois } from "./commun";

/** Mois précédent, mois affiché, mois suivant. */
export function ChoixDuMois({ month, sent, href }: { month: string; sent: Mois["sent"]; href: Adresse }) {
  return (
    <div className="mb-4 flex flex-wrap items-center gap-2" data-transport-month>
      <Link
        href={href({ mois: addMonths(month, -1), salarie: null })}
        className={`${btn} border border-border`}
        aria-label="Mois précédent"
      >
        <ChevronLeft className="h-4 w-4" aria-hidden />
      </Link>
      <span className={`${btn} bg-accent text-white`}>{monthName(month)}</span>
      <Link
        href={href({ mois: addMonths(month, 1), salarie: null })}
        className={`${btn} border border-border`}
        aria-label="Mois suivant"
      >
        <ChevronRight className="h-4 w-4" aria-hidden />
      </Link>
      {sent && <Badge tone="info">Fin de mois déjà envoyée à la comptable</Badge>}
    </div>
  );
}

/** Dossiers valides, à vérifier, manquants, et montant sur la paie. */
export function Totaux({
  totals,
  payrollTotal,
  month,
}: {
  totals: Mois["totals"];
  payrollTotal: Mois["payrollTotal"];
  month: string;
}) {
  const missing = totals.manquant + totals.expire;
  const tile = (n: number | string, label: string, tone?: "warn" | "ko", wide = false) => (
    <div
      className={cn(
        "min-w-28 rounded-tile border border-border px-3.5 py-2.5",
        wide && "col-span-2",
        tone === "warn" && "border-warning/30 bg-warning/8",
        tone === "ko" && "border-danger/30 bg-danger/8",
      )}
    >
      <b className={cn("block text-lg", tone === "warn" && "text-warning", tone === "ko" && "text-danger")}>{n}</b>
      <span className="text-xs text-muted">{label}</span>
    </div>
  );
  return (
    <div className="mb-4 grid grid-cols-2 gap-2.5 sm:flex sm:flex-wrap" data-transport-totals>
      {tile(totals.valide + totals.transmis, "Valides")}
      {tile(totals.a_verifier, "À vérifier", totals.a_verifier ? "warn" : undefined)}
      {tile(missing, "Manquants ou expirés", missing ? "ko" : undefined)}
      {tile(totals.expire_bientot, "Expire bientôt", totals.expire_bientot ? "warn" : undefined)}
      {totals.a_regulariser > 0 && tile(totals.a_regulariser, "À régulariser", "ko")}
      {payrollTotal != null &&
        tile(
          euros(payrollTotal),
          `Sur la paie ${deMois(monthName(month).split(" ")[0] ?? "")}`,
          undefined,
          !totals.a_regulariser,
        )}
    </div>
  );
}
