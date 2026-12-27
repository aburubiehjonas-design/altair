import Link from "next/link";
import { AlertTriangle } from "lucide-react";
import { Money } from "@/lib/finance";
import { bankCategoryLabel } from "@/lib/bank/rules";
import { type categoryBreakdown } from "@/lib/services/finance/bank-tresorerie";
import { Card } from "@/components/ui/primitives";
import { day, eur, type Releves } from "./commun";

/** Solde de chaque compte. */
export function Comptes({ accounts }: { accounts: Releves["accounts"] }) {
  return (
    <Card className="min-w-0">
      <h2 className="mb-2 text-lead font-semibold text-fg">Comptes</h2>
      <ul className="divide-y divide-border">
        {accounts.map((a) => (
          <li key={a.account.id} className="flex flex-wrap items-center justify-between gap-2 py-2.5 text-sm">
            <span>
              <span className="font-medium">{a.account.name}</span>
              {a.account.ibanLast4 && <span className="text-muted"> · …{a.account.ibanLast4}</span>}
              <span className="block text-xs text-muted">
                {a.lastOperation ? `Dernière opération le ${day(a.lastOperation)}` : "Aucun relevé importé"}
                {a.toClassify ? ` · ${a.toClassify} à classer` : ""}
              </span>
              {a.statementGap && (
                <span className="block text-xs text-warning">
                  <AlertTriangle className="mr-1 inline h-3.5 w-3.5" aria-hidden />
                  Écart de {eur(a.statementGap)} avec le solde du relevé
                </span>
              )}
            </span>
            <span className="num text-base font-semibold">{eur(a.balance)}</span>
          </li>
        ))}
      </ul>
    </Card>
  );
}

/** Entrées et sorties du mois en cours, par catégorie. */
export function MoisParCategorie({
  breakdown,
  establishmentId,
  today,
}: {
  breakdown: Awaited<ReturnType<typeof categoryBreakdown>>;
  establishmentId: string;
  today: string;
}) {
  const month = today.slice(0, 7);
  return (
    <Card className="min-w-0">
      <h2 className="mb-2 text-lead font-semibold text-fg">Ce mois-ci par catégorie</h2>
      {breakdown.length ? (
        <ul className="divide-y divide-border text-sm">
          {breakdown.map((b) => (
            <li key={b.category ?? "none"} className="flex items-center justify-between gap-2 py-2">
              <Link
                href={`/banque/operations?e=${establishmentId}&c=${b.category ?? "a_classer"}&from=${month}-01&to=${today}`}
                className={`py-1 hover:text-accent ${b.category ? "" : "text-warning"}`}
              >
                {bankCategoryLabel(b.category)} <span className="text-xs text-muted">({b.n})</span>
              </Link>
              <span className={`num font-medium ${Money.of(b.total).isNegative() ? "" : "text-success"}`}>
                {eur(b.total)}
              </span>
            </li>
          ))}
        </ul>
      ) : (
        <p className="text-sm text-muted">Aucune opération ce mois-ci.</p>
      )}
    </Card>
  );
}
