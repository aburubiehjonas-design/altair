/** Trésorerie : soldes des comptes et TVA estimée. */
import { type CashPosition } from "@/lib/services/finance/cash-position";
import { Card } from "@/components/ui/primitives";
import { eur, fr } from "./cash-commun";

export function ComptesEtTva({ p }: { p: CashPosition }) {
  return (
    <Card className="min-w-0">
      <h2 className="mb-2 text-lead font-semibold text-fg">Comptes</h2>
      {p.accounts.length ? (
        <ul className="divide-y divide-border text-sm">
          {p.accounts.map((a, k) => (
            <li key={k} className="flex items-center justify-between gap-2 py-2.5">
              <span>
                <span className="font-medium">{a.name}</span>
                <span className="block text-xs text-muted">
                  {a.source}
                  {a.currency && a.currency !== "EUR" ? ` · ${a.currency}` : ""}
                </span>
              </span>
              <span className="num text-base font-semibold">
                {a.balance === null ? "Donnée manquante" : eur(a.balance)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">Donnée manquante : aucun compte lu dans Pennylane ni ajouté dans ALTAIR.</p>
      )}

      <h2 className="mb-2 mt-5 text-lead font-semibold text-fg">TVA estimée</h2>
      {p.vat.length ? (
        <ul className="divide-y divide-border text-sm">
          {p.vat.map((v) => (
            <li key={v.dueDate} className="py-2">
              <div className="flex items-center justify-between gap-2">
                <span>
                  {fr(v.period.from)} → {fr(v.period.to)} · échéance {fr(v.dueDate)}
                </span>
                <span className="num font-semibold">{v.net === null ? "Donnée manquante" : eur(v.net)}</span>
              </div>
              <p className="text-xs text-muted">
                Collectée {v.collected === null ? "inconnue" : eur(v.collected)} · déductible{" "}
                {v.deductible === null ? "inconnue" : eur(v.deductible)}
                {v.warnings.length ? ` · ${v.warnings.join(" ")}` : ""}
              </p>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">
          {p.settings.vatRegime
            ? "Aucune échéance de TVA sur la période."
            : "Régime de TVA non renseigné (réglages ci-dessous)."}
        </p>
      )}
      <p className="mt-2 text-xs text-muted">
        Estimation ALTAIR : la déclaration et le montant officiels restent ceux de Pennylane ou de votre
        expert-comptable.
      </p>
    </Card>
  );
}
