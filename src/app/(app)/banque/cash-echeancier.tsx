/** Trésorerie : échéances à venir et en retard. */
import { Money } from "@/lib/finance";
import { type CashPosition } from "@/lib/services/finance/cash-position";
import { Badge, Card } from "@/components/ui/primitives";
import { day, eur, fr, KIND } from "./cash-commun";

export function Echeancier({ p }: { p: CashPosition }) {
  return (
    <Card id="echeancier" className="min-w-0 scroll-mt-20">
      <h2 className="mb-2 text-lead font-semibold text-fg">
        Échéancier <span className="text-sm font-normal text-muted">({p.due.length})</span>
      </h2>
      {p.due.length ? (
        <ul className="divide-y divide-border text-sm">
          {p.due.slice(0, 60).map((d, k) => (
            <li
              key={`${d.kind}-${d.ref ?? k}-${d.date}`}
              className="flex flex-wrap items-center gap-x-2 gap-y-1 py-2.5"
            >
              <span className={`shrink-0 text-xs sm:w-24 ${d.overdue ? "font-semibold text-warning" : "text-muted"}`}>
                {d.overdue ? `En retard (${fr(d.date)})` : day(d.date)}
              </span>
              <Badge tone={KIND[d.kind].tone}>{KIND[d.kind].label}</Badge>
              <span
                className="min-w-0 max-sm:order-first max-sm:basis-full max-sm:font-medium sm:flex-1 sm:truncate"
                title={`${d.label} · source : ${d.source}${d.estimated ? " · date ou montant estimé" : ""}`}
              >
                {d.label}
              </span>
              {/* Hors du libellé coupé : avec un nom long, « estimé » disparaissait et le montant passait pour sûr (C11-170). */}
              {d.estimated && <span className="shrink-0 text-xs text-muted">estimé</span>}
              <span
                className={`num font-medium max-sm:ml-auto ${Money.of(d.amount).isNegative() ? "" : "text-success"}`}
              >
                {eur(d.amount)}
              </span>
            </li>
          ))}
          {p.due.length > 60 && (
            <li className="py-2.5 text-xs text-muted">
              Les 60 premières échéances sont affichées ; les {p.due.length - 60} suivantes sont comptées dans le solde
              prévu.
            </li>
          )}
        </ul>
      ) : (
        <p className="text-sm text-muted">Aucune échéance sur la période.</p>
      )}
    </Card>
  );
}
