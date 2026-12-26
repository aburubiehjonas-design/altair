import { PhoneTable } from "@/components/ui/phone-table";
import { BUDGET_BASES, BUDGET_BASIS_LABEL } from "@/lib/finance";
import { Alert, Card, CardTitle, Input, Select, tableClass } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { applyHistoryAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";
import { monthLabel, pctFr, eur, frDate, frDay, signed, histRow } from "./budget-commun";
import type { BudgetPageData } from "./budget-donnees";

/** Budget proposé à partir de l'historique. */
export function BudgetHistoryCard({
  canEdit,
  hb,
  hg,
  month,
  preview,
  previewError,
  single,
}: {
  canEdit: BudgetPageData["canEdit"];
  hb: BudgetPageData["hb"];
  hg: BudgetPageData["hg"];
  month: BudgetPageData["month"];
  preview: BudgetPageData["preview"];
  previewError: BudgetPageData["previewError"];
  single: NonNullable<BudgetPageData["single"]>;
}) {
  return (
    <Card className="mt-6" data-budget-history>
      <CardTitle hint="ALTAIR part de vos chiffres passés et applique le pourcentage choisi. Les produits et les salaires montent avec les ventes ; les autres charges ne bougent pas.">
        Objectifs automatiques depuis l&apos;historique — {monthLabel(month)}
      </CardTitle>
      <form
        method="get"
        action="/finance/budget"
        className="flex flex-wrap items-end gap-2"
        aria-label="Calculer les objectifs depuis l'historique"
      >
        <input type="hidden" name="m" value={month} />
        <input type="hidden" name="e" value={single.id} />
        <div>
          <label htmlFor="h-b" className="mb-1 block text-xs text-muted">
            Comparer à
          </label>
          <Select id="h-b" name="hb" defaultValue={hb} className="h-9 min-w-56 text-meta">
            {BUDGET_BASES.map((x) => (
              <option key={x} value={x}>
                {BUDGET_BASIS_LABEL[x]}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <label htmlFor="h-g" className="mb-1 block text-xs text-muted">
            Évolution visée (%)
          </label>
          <Input
            id="h-g"
            name="hg"
            inputMode="decimal"
            defaultValue={hg}
            placeholder="ex. 5 ou -3"
            className="h-9 w-32 text-meta"
          />
        </div>
        <button
          type="submit"
          className="h-10 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-sm"
        >
          Calculer
        </button>
      </form>
      {previewError && (
        <div className="mt-3">
          <Alert tone="warning" title={previewError} />
        </div>
      )}
      {preview && (
        <div className="mt-4 space-y-3" data-history-preview>
          <p className="text-sm text-muted">
            Base : {BUDGET_BASIS_LABEL[preview.basis].toLowerCase()} (du {frDate(preview.basePeriod.from)} au{" "}
            {frDate(preview.basePeriod.to)}), évolution {signed(preview.growthPct)} %
            {preview.targets.dayFactor !== "1.0000"
              ? `, ajustée au nombre de jours (× ${preview.targets.dayFactor.replace(".", ",")})`
              : ""}
            .
            {preview.base.revenueFrom === "historique" && (
              <span className="block" data-budget-base-history>
                Sans vente enregistrée sur ce mois de base : chiffre d'affaires et couverts tirés de l'historique
                mensuel importé des exports Cashpad (Ventes › Historique mensuel).
              </span>
            )}
          </p>
          {preview.basePartial && !preview.baseSalesUntil && (
            <Alert tone="info" title="La base ne compte qu'une partie du mois.">
              ALTAIR prend les jours connus et les ramène à un mois entier. Vérifiez l&apos;objectif si ces jours ne
              ressemblent pas au reste du mois.
            </Alert>
          )}
          {preview.baseSalesUntil && (
            <Alert tone="warning" title={`Dernière vente reçue le ${frDate(preview.baseSalesUntil)}.`}>
              La base s&apos;arrête à ce jour, puis ALTAIR la ramène à un mois entier. Importez la suite pour un
              objectif plus sûr.
            </Alert>
          )}
          {preview.baseHoles && (
            <Alert tone="warning" title="Il manque des ventes au milieu de la base.">
              Aucune vente {preview.baseHoles} L&apos;objectif calculé est trop bas : importez ces ventes avant
              d&apos;enregistrer. Restaurant fermé ces jours-là : rien ne manque.
            </Alert>
          )}
          {preview.basePurchasesGap && (
            <Alert tone="warning" title="Il manque sans doute des factures d'achat dans la base.">
              Achats lus : {pctFr(preview.basePurchasesGap.currentPct)} du chiffre d&apos;affaires, contre{" "}
              {pctFr(preview.basePurchasesGap.usualPct)} d&apos;habitude. Les charges, le coût nourriture et le coût
              boissons ne sont pas calculés ; vos valeurs déjà saisies restent.
            </Alert>
          )}
          <div className="overflow-x-auto">
            <PhoneTable roomy className={tableClass}>
              <thead>
                <tr>
                  <th>Indicateur</th>
                  <th className="text-right">Base</th>
                  <th className="text-right">Objectif calculé</th>
                </tr>
              </thead>
              <tbody>
                {histRow({
                  k: "revenueHt",
                  label: "Chiffre d'affaires HT",
                  base: preview.base.revenueHt && eur(preview.base.revenueHt),
                  target: preview.targets.revenueHt && eur(preview.targets.revenueHt),
                })}
                {histRow({
                  k: "covers",
                  label: "Couverts",
                  base: preview.base.covers && Number(preview.base.covers).toLocaleString("fr-FR"),
                  target: preview.targets.covers === null ? null : preview.targets.covers.toLocaleString("fr-FR"),
                })}
                {histRow({
                  k: "chargesHt",
                  label: "Charges d'exploitation HT",
                  base: preview.base.chargesHt && eur(preview.base.chargesHt),
                  target: preview.targets.chargesHt && eur(preview.targets.chargesHt),
                })}
                {histRow({
                  k: "foodCostPct",
                  label: "Coût nourriture",
                  base:
                    preview.base.food &&
                    `${eur(preview.base.food)}${preview.targets.foodCostPct ? ` (${pctFr(preview.targets.foodCostPct)} du CA${preview.base.foodRevenueHt ? " nourriture" : ""})` : ""}`,
                  target: preview.targets.foodCostPct && pctFr(preview.targets.foodCostPct),
                })}
                {histRow({
                  k: "beverageCostPct",
                  label: "Coût boissons",
                  base:
                    preview.base.beverage &&
                    `${eur(preview.base.beverage)}${preview.targets.beverageCostPct ? ` (${pctFr(preview.targets.beverageCostPct)} du CA${preview.base.drinksRevenueHt ? " boissons" : ""})` : ""}`,
                  target: preview.targets.beverageCostPct && pctFr(preview.targets.beverageCostPct),
                })}
                {histRow({
                  k: "laborCostPct",
                  label: "Coût du personnel",
                  base:
                    preview.base.payroll &&
                    `${eur(preview.base.payroll)}${preview.targets.laborCostPct ? ` (${pctFr(preview.targets.laborCostPct)} du CA)` : ""}`,
                  target: preview.targets.laborCostPct && pctFr(preview.targets.laborCostPct),
                })}
              </tbody>
            </PhoneTable>
          </div>
          {preview.targets.chargesHt && (
            <p className="text-xs text-muted">
              Charges visées = charges fixes {eur(preview.targets.fixedChargesHt!)} + charges variables{" "}
              {eur(preview.targets.variableChargesHt!)} (nourriture, boissons et salaires au même ratio que la base).
            </p>
          )}
          {preview.targets.missing.length > 0 && (
            <Alert tone="info" title="Certaines valeurs n'ont pas de base : Donnée manquante.">
              Sans ventes, couverts ou charges fiables sur la période de base, ALTAIR ne calcule pas d&apos;objectif
              pour cette ligne et garde la valeur déjà saisie.
            </Alert>
          )}
          {canEdit && (
            <ActionForm
              action={applyHistoryAction}
              hidden={{ establishmentId: single.id, month, basis: preview.basis, growthPct: preview.growthPct }}
              submit="Enregistrer ces objectifs"
              className="space-y-2"
            >
              {preview.basis === "last_year" && month.slice(5) !== "12" && (
                <label className="flex items-center gap-2 text-xs text-muted">
                  <input type="checkbox" name="untilDecember" value="1" className="h-4 w-4" />
                  Calculer aussi chaque mois suivant jusqu&apos;en décembre (chacun depuis son mois de l&apos;année
                  précédente)
                </label>
              )}
            </ActionForm>
          )}
          <details className="rounded-xl border border-border bg-surface-2/60 px-4 py-3" data-history-days>
            <summary className="cursor-pointer text-sm font-medium">
              Objectif jour par jour ({preview.daysTotalHt ? `total ${eur(preview.daysTotalHt)}` : "Donnée manquante"})
              — même jour de la semaine il y a 364 jours, {signed(preview.growthPct)} %
            </summary>
            {preview.daysWithoutBase > 0 && (
              <p className="mt-2 text-xs text-muted">
                {pluriel(preview.daysWithoutBase, "jour")} sans vente l&apos;an dernier : Donnée manquante.
              </p>
            )}
            <div className="mt-2 overflow-x-auto">
              <PhoneTable className={tableClass}>
                <thead>
                  <tr>
                    <th>Jour</th>
                    <th>Comparé au</th>
                    <th className="text-right">CA HT l&apos;an dernier</th>
                    <th className="text-right">Objectif CA HT</th>
                  </tr>
                </thead>
                <tbody>
                  {preview.days.map((d) => (
                    <tr key={d.date}>
                      <td>{frDay(d.date)}</td>
                      <td className="text-muted">{frDay(d.baseDate)}</td>
                      <td className="num text-right">
                        {d.baseRevenueHt ? (
                          eur(d.baseRevenueHt)
                        ) : (
                          <span data-manque="Aucune vente connue le jour comparé." className="text-muted">
                            Donnée manquante
                          </span>
                        )}
                      </td>
                      <td className="num text-right font-medium">
                        {d.targetHt ? eur(d.targetHt) : <span className="text-muted">Donnée manquante</span>}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </PhoneTable>
            </div>
          </details>
          <p className="text-xs text-muted">
            Un objectif n&apos;est pas un résultat. La base est le réalisé estimé d&apos;ALTAIR ; la comptabilité
            officielle reste Pennylane.
          </p>
        </div>
      )}
    </Card>
  );
}
