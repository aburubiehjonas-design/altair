/** Page Catégories Pennylane : factures laissées hors du résultat. */
import { PhoneTable } from "@/components/ui/phone-table";
import { Money, formatEUR } from "@/lib/finance";
import { Alert, Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { pluriel } from "@/lib/format/pluriel";
import { frDate, type Apercu } from "./categories-commun";

export function AlerteNonComptees({ o, aRanger }: { o: Apercu; aRanger: number }) {
  // Une catégorie vue seulement sur des opérations bancaires : rien ne manque au résultat, il reste à la ranger.
  if (o.unsortedCount === 0)
    return (
      <div className="mb-4">
        <Alert tone="warning" title={`${pluriel(aRanger, "catégorie")} à ranger`}>
          <p className="text-xs">
            Aucune facture ne manque au résultat pour l&apos;instant. Choisissez leur poste ci-dessous : leurs
            prochaines factures seront comptées.
          </p>
        </Alert>
      </div>
    );
  return (
    <div className="mb-4">
      <Alert
        tone="warning"
        title={`${pluriel(o.unsortedCount, "facture non comptée", "factures non comptées")} dans le résultat : ${formatEUR(Money.of(o.unsortedHt))} HT sur 12 mois`}
      >
        <p className="text-xs">
          Factures « Non catégorisé » ou dont la catégorie n&apos;a pas encore de poste ALTAIR. Catégorisez-les dans
          Pennylane (elles seront relues à la prochaine lecture) ou rangez la catégorie ci-dessous. Tant que ce
          n&apos;est pas fait, le bénéfice est surestimé d&apos;autant.
        </p>
      </Alert>
    </div>
  );
}

export function FacturesNonComptees({ o }: { o: Apercu }) {
  return (
    <Card className="mt-6" data-section="pennylane-unsorted">
      <CardTitle hint="À catégoriser dans Pennylane : ALTAIR les relit à chaque lecture.">
        Factures non comptées
      </CardTitle>
      {o.unsortedCount > o.unsorted.length && (
        <p className="mb-3 text-xs text-muted">
          Les {o.unsorted.length} plus récentes sur {o.unsortedCount}. Les suivantes apparaissent quand celles-ci sont
          catégorisées ; le total du haut de la page les compte toutes.
        </p>
      )}
      <div className="overflow-x-auto">
        <PhoneTable className={tableClass}>
          <thead>
            <tr>
              <th>Date</th>
              <th>Fournisseur</th>
              <th>N°</th>
              <th className="text-right">HT non compté</th>
              <th>Motif</th>
            </tr>
          </thead>
          <tbody>
            {o.unsorted.map((u) => (
              <tr key={u.id}>
                <td>{frDate(u.date)}</td>
                <td>{u.supplier ?? "—"}</td>
                <td>{u.number ?? "—"}</td>
                <td className="num text-right">{u.amountHt ? formatEUR(Money.of(u.amountHt)) : "Donnée manquante"}</td>
                <td className="text-xs">{u.reason}</td>
              </tr>
            ))}
          </tbody>
        </PhoneTable>
      </div>
    </Card>
  );
}
