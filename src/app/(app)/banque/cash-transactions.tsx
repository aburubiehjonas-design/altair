/** Trésorerie : transactions Pennylane des 90 derniers jours. */
import { PHONE_ROWS } from "@/components/ui/phone-cards";
import Link from "next/link";
import { Money } from "@/lib/finance";
import { bankCategoryLabel } from "@/lib/bank/rules";
import { type CashPosition } from "@/lib/services/finance/cash-position";
import { Badge, Card, tableClass } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { eur, fr } from "./cash-commun";

export function TransactionsPennylane({ p, estId }: { p: CashPosition; estId: string }) {
  return (
    <Card className="min-w-0 xl:col-span-2">
      <h2 className="mb-1 text-lead font-semibold text-fg">Transactions Pennylane des 90 derniers jours</h2>
      <p className="mb-2 text-xs text-muted">
        {pluriel(p.txStats.total, "transaction")} · {pluriel(p.txStats.classified, "classée")} automatiquement ·{" "}
        {pluriel(p.txStats.matched, "rapprochée")} d&apos;une facture ou d&apos;une journée de ventes. Classement :
        catégorie posée dans Pennylane, sinon{" "}
        <Link href={`/banque/comptes?e=${estId}`} className="text-accent hover:underline">
          vos règles
        </Link>
        . Rien n&apos;est modifié dans Pennylane.
      </p>
      {p.txs.length ? (
        <div className="overflow-x-auto">
          {/* Téléphone : une fiche par opération, montant visible sans glisser (audit du 23/12, tour 7). */}
          <table className={`${tableClass} md:min-w-[640px] ${PHONE_ROWS}`}>
            <thead>
              <tr className="text-left text-xs text-muted">
                <th className="py-1.5 pr-2 font-medium">Date</th>
                <th className="pr-2 font-medium">Libellé</th>
                <th className="pr-2 font-medium">Catégorie</th>
                <th className="pr-2 font-medium">Rapprochement</th>
                <th className="text-right font-medium">Montant</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-border">
              {p.txs.slice(0, 80).map((t) => (
                <LigneTransaction key={t.id} t={t} />
              ))}
            </tbody>
          </table>
          {p.txs.length > 80 && (
            <p className="pt-3 text-xs text-muted">
              Les 80 plus récentes sont affichées, sur {p.txs.length} lues depuis 90 jours.{" "}
              <Link href={`/banque/mouvements?e=${estId}`} className="font-medium text-accent hover:underline">
                Voir tous les mouvements
              </Link>
            </p>
          )}
        </div>
      ) : (
        <p className="text-sm text-muted">
          {p.connected
            ? "Aucune transaction lue (droit « Transactions » manquant sur la clé Pennylane ?)."
            : "Connectez Pennylane pour lire les transactions."}
        </p>
      )}
    </Card>
  );
}

function LigneTransaction({ t }: { t: CashPosition["txs"][number] }) {
  return (
    <tr>
      <td className="whitespace-nowrap py-2 pr-2 text-xs text-muted" data-label="Date">
        {fr(t.date)}
      </td>
      <td className="max-w-[260px] truncate pr-2 max-md:!block max-md:font-medium" title={t.label ?? ""}>
        {t.label ?? "—"}
        {t.account && <span className="block text-xs text-muted">{t.account}</span>}
      </td>
      <td className={`pr-2 text-xs max-md:text-right ${t.category ? "" : "text-warning"}`} data-label="Catégorie">
        <span>
          {bankCategoryLabel(t.category)}
          {t.categorySource === "pennylane" && <span className="text-muted"> · Pennylane</span>}
        </span>
      </td>
      <td className="pr-2 text-xs max-md:text-right" data-label="Rapprochement">
        <span>
          {t.match?.kind === "invoice" ? (
            <>
              {t.match.invoice.label}
              {t.match.confidence === "probable" && (
                <Badge tone="warning" className="ml-1">
                  probable
                </Badge>
              )}
            </>
          ) : t.match?.kind === "sales" ? (
            <>
              Ventes {t.match.method === "card" ? "carte" : "espèces"} du {fr(t.match.date)} ({eur(t.match.expected)})
              {t.match.confidence === "probable" && (
                <Badge tone="warning" className="ml-1">
                  commission ?
                </Badge>
              )}
            </>
          ) : (
            <span className="text-muted">—</span>
          )}
        </span>
      </td>
      <td
        className={`num text-right font-medium ${Money.of(t.amount).isNegative() ? "" : "text-success"}`}
        data-label="Montant"
      >
        {eur(t.amount)}
      </td>
    </tr>
  );
}
