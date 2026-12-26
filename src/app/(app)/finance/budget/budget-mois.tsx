import { pourquoiManque } from "@/lib/help/manques";
import { lateSalesNotice } from "@/lib/home/late-sales";
import { PhoneTable } from "@/components/ui/phone-table";
import Link from "next/link";
import { Money, formatEUR, allMissing } from "@/lib/finance";
import { Alert, Card, CardTitle, tableClass } from "@/components/ui/primitives";
import { StatusBadge, formatFigure } from "@/components/finance/figure";
import { pluriel } from "@/lib/format/pluriel";
import { monthLabel, shift, fmtTarget } from "./budget-commun";
import type { BudgetPageData } from "./budget-donnees";

/** Budget et réel du mois. */
export function BudgetVsActualCard({
  b,
  canEdit,
  month,
  q,
  scope,
}: {
  b: BudgetPageData["b"];
  canEdit: BudgetPageData["canEdit"];
  month: BudgetPageData["month"];
  q: BudgetPageData["q"];
  scope: BudgetPageData["scope"];
}) {
  return (
    <Card className="max-sm:[&>header]:flex-col" data-budget-vs-actual>
      <CardTitle
        hint={
          b.current
            ? b.elapsed
              ? `Mois en cours : ${pluriel(b.elapsed, "jour terminé", "jours terminés")} sur ${b.daysInMonth}. Réalisé et objectif à date s'arrêtent à hier. L'objectif de ventes suit vos jours forts et vos fermetures.`
              : "Le mois commence aujourd'hui : la comparaison démarre demain, avec une première journée terminée."
            : "Mois complet."
        }
        action={
          <span className="flex shrink-0 flex-wrap gap-2 text-sm">
            <Link
              href={q(shift(month, -1))}
              className="inline-flex h-8 items-center justify-center whitespace-nowrap rounded-btn border border-border bg-surface px-3 text-meta font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
            >
              ← Mois précédent
            </Link>
            <Link
              href={q(shift(month, 1))}
              className="inline-flex h-8 items-center justify-center whitespace-nowrap rounded-btn border border-border bg-surface px-3 text-meta font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
            >
              Mois suivant →
            </Link>
          </span>
        }
      >
        Budget et réalisé — {monthLabel(month)}
      </CardTitle>
      {!b.complete && (
        <div className="mb-3">
          <Alert
            tone="info"
            title={
              b.budgeted === 0
                ? "Aucun objectif saisi pour ce mois."
                : `Objectifs saisis pour ${pluriel(b.budgeted, "établissement")} sur ${b.establishments} : le cumul n'est pas comparable.`
            }
          >
            {canEdit ? "Saisissez les objectifs ci-dessous" : "La direction peut les saisir"}
            {scope.selection === "all" && scope.establishments.length > 1 ? " (choisissez un établissement)." : "."}
          </Alert>
        </div>
      )}
      {b.salesLate.length > 0 && (
        <div className="mb-3" data-late-sales>
          <Alert tone="warning" title="Ventes pas toutes reçues : pas de retard annoncé">
            {lateSalesNotice(
              b.salesLate,
              new Map(
                scope.establishments.filter((e) => scope.establishmentIds.includes(e.id)).map((e) => [e.id, e.name]),
              ),
            )}{" "}
            Le réalisé est trop bas et les coûts en % du CA trop hauts.
          </Alert>
        </div>
      )}
      {b.purchasesGap && (
        <div className="mb-3" data-purchases-gap>
          <Alert tone="warning" title="Achats sans doute incomplets : les coûts paraissent trop bas">
            Achats de marchandises à {b.purchasesGap.currentPct.replace(".", ",")} % du CA, contre{" "}
            {b.purchasesGap.usualPct.replace(".", ",")} % l&apos;an dernier sur la même période. Des factures
            d&apos;achat ne sont pas encore arrivées : un coût nourriture ou boissons « tenu » ici peut ne pas
            l&apos;être. Avec la part habituelle, il manquerait environ {formatEUR(Money.of(b.purchasesGap.missingHt))}{" "}
            HT d&apos;achats (estimation).
          </Alert>
        </div>
      )}
      {(b.budgeted > 0 || !allMissing(b.lines.map((l) => l.actual))) && (
        <>
          <div className="overflow-x-auto">
            <PhoneTable className={tableClass}>
              <thead>
                <tr>
                  <th>Indicateur</th>
                  <th className="text-right">Objectif du mois</th>
                  {b.current && <th className="text-right">Objectif à date</th>}
                  <th className="text-right">Réalisé</th>
                  <th className="text-right">Écart</th>
                  <th>Statut</th>
                </tr>
              </thead>
              <tbody>
                {b.lines.map((l) => (
                  <tr key={l.key} data-budget-line={l.key}>
                    <td>{l.label}</td>
                    <td className="num text-right">{fmtTarget(l, l.target)}</td>
                    {b.current && (
                      <td className="num text-right text-muted">
                        {l.unit === "percent" ? "—" : fmtTarget(l, l.targetToDate)}
                      </td>
                    )}
                    <td className="num text-right">
                      {l.actual.value === null ? (
                        <span data-manque={pourquoiManque(l.actual)} className="text-muted">
                          Donnée manquante
                        </span>
                      ) : (
                        formatFigure(l.actual)
                      )}
                    </td>
                    <td
                      className={`num text-right font-medium ${l.favourable === true ? "text-success" : l.favourable === false ? "text-danger" : "text-muted"}`}
                      data-gap
                    >
                      {l.unit === "percent"
                        ? l.gapPts === null
                          ? "—"
                          : `${l.gapPts.startsWith("-") ? "" : "+"}${l.gapPts.replace(".", ",")} pt`
                        : l.attainment === null
                          ? "—"
                          : `${l.attainment.replace(".", ",")} % de l'objectif`}
                    </td>
                    <td>
                      <StatusBadge status={l.actual.status} />
                    </td>
                  </tr>
                ))}
              </tbody>
            </PhoneTable>
          </div>
          <p className="mt-2 text-xs text-muted">
            Vert : objectif tenu (CA et couverts atteints, charges et ratios de coût sous l&apos;objectif). Coût
            nourriture en % du CA nourriture et boissons en % du CA boissons (comme Mon argent) quand la caisse les
            distingue, sinon du CA HT ; personnel en % du CA HT ; écart en points.
          </p>
        </>
      )}
    </Card>
  );
}
