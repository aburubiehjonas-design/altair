import { pourquoiManque } from "@/lib/help/manques";
import { OpenedSince } from "@/components/ui/opened-since";
import { lateSalesNotice } from "@/lib/home/late-sales";
import { PhoneTable } from "@/components/ui/phone-table";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import {
  budgetFromHistory,
  budgetVsActual,
  budgetYear,
  budgetYearGoal,
  BudgetError,
  type BudgetLine,
  type HistoryPreview,
} from "@/lib/services/finance/budget";
import {
  BUDGET_BASES,
  BUDGET_BASIS_LABEL,
  Money,
  formatEUR,
  isBudgetBasis,
  type BudgetBasis,
  allMissing,
} from "@/lib/finance";
import { Alert, Card, CardTitle, Input, Label, PageHeader, Select, tableClass } from "@/components/ui/primitives";
import { ActionForm } from "@/components/ui/action-form";
import { StatusBadge, formatFigure } from "@/components/finance/figure";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../scope-data";
import { applyHistoryAction, saveBudgetAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";
import { SubmitOnChange } from "@/components/ui/submit-on-change";
import { isMonthKey } from "@/lib/web/params";

export const metadata: Metadata = { title: "Budget mensuel" };
const MONTHS = [
  "Janvier",
  "Février",
  "Mars",
  "Avril",
  "Mai",
  "Juin",
  "Juillet",
  "Août",
  "Septembre",
  "Octobre",
  "Novembre",
  "Décembre",
];
const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const shift = (m: string, n: number) => {
  const d = new Date(Date.UTC(Number(m.slice(0, 4)), Number(m.slice(5, 7)) - 1 + n, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
};
const pctFr = (v: string) => `${v.replace(".", ",")} %`;
const eur = (v: string) => formatEUR(Money.of(v));
const fmtTarget = (l: BudgetLine, v: string | null) =>
  v === null ? "—" : l.unit === "EUR" ? eur(v) : l.unit === "percent" ? pctFr(v) : Number(v).toLocaleString("fr-FR");
const input = (v: string | number | null | undefined) =>
  v === null || v === undefined
    ? ""
    : String(v)
        .replace(/\.0+$/, "")
        .replace(/(\.\d*?)0+$/, "$1")
        .replace(".", ",");

const DAYS = ["dim.", "lun.", "mar.", "mer.", "jeu.", "ven.", "sam."];
const frDate = (iso: string) => `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}`;
const frDay = (iso: string) => `${DAYS[new Date(`${iso}T00:00:00Z`).getUTCDay()]} ${frDate(iso)}`;
const signed = (v: string) => `${v.startsWith("-") ? "" : "+"}${v.replace(/\.00$/, "").replace(".", ",")}`;
function HistRow({ k, label, base, target }: { k: string; label: string; base: string | null; target: string | null }) {
  return (
    <tr data-history-line={k}>
      <td>{label}</td>
      <td className="num text-right text-muted">{base ?? "Donnée manquante"}</td>
      <td className="num text-right font-medium">{target ?? <span className="text-muted">Donnée manquante</span>}</td>
    </tr>
  );
}

export default async function BudgetPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("finance.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const today = todayParis();
  const rawM = typeof sp.m === "string" ? sp.m : "";
  // Un budget se saisit de 2000 à 2100 : une autre année dans l'adresse ouvre le mois en cours, pas une page d'erreur.
  const month = isMonthKey(rawM) && /^(20|2100)/.test(rawM) ? rawM : today.slice(0, 7);
  const canEdit = hasPermission(s.ctx, "budget.manage");
  const b = await budgetVsActual(s.ctx, scope.establishmentIds, month, today);
  const single =
    scope.selection !== "all"
      ? scope.establishments.find((e) => e.id === scope.selection)
      : scope.establishments.length === 1
        ? scope.establishments[0]
        : undefined;
  const year = single ? await budgetYear(s.ctx, single.id, Number(month.slice(0, 4))) : null;
  const goal = await budgetYearGoal(s.ctx, scope.establishmentIds, Number(month.slice(0, 4)), today);
  const hb: BudgetBasis = isBudgetBasis(sp.hb) ? sp.hb : "last_year";
  // « Calculer » sans pourcentage : garder les mêmes chiffres, au lieu de ne rien répondre (Aide, tour 56).
  const hg = typeof sp.hg === "string" ? sp.hg.trim() || "0" : "";
  let preview: HistoryPreview | null = null;
  let previewError: string | null = null;
  if (single && hg) {
    try {
      preview = await budgetFromHistory(s.ctx, single.id, month, hb, hg);
    } catch (e) {
      if (e instanceof BudgetError) previewError = e.message;
      else throw e;
    }
  }
  const q = (m: string) => `/finance/budget?m=${m}${scope.selection !== "all" ? `&e=${scope.selection}` : ""}`;

  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Finance"
        title="Budget mensuel"
        description="Vos objectifs du mois face au réalisé estimé d'ALTAIR (ventes importées, achats et charges saisis). Un objectif n'est pas un résultat ; la comptabilité officielle reste Pennylane."
        actions={
          <form
            method="get"
            action="/finance/budget"
            className="flex flex-wrap items-end gap-2"
            aria-label="Choisir le mois et l'établissement"
          >
            <div>
              <label htmlFor="b-e" className="mb-1 block text-xs text-muted">
                Établissement
              </label>
              <Select id="b-e" name="e" defaultValue={scope.selection} className="h-9 min-w-48 text-meta">
                {scope.establishments.length > 1 && <option value="all">Tous les établissements</option>}
                {scope.establishments.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label htmlFor="b-m" className="mb-1 block text-xs text-muted">
                Mois
              </label>
              <Input id="b-m" name="m" type="month" defaultValue={month} className="h-9 text-meta" />
            </div>
            <SubmitOnChange />
            <button
              data-soc-fallback
              type="submit"
              className="h-10 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-sm"
            >
              Afficher
            </button>
          </form>
        }
      />
      {scope.error && (
        <div className="mb-4">
          <Alert tone="warning" title={scope.error} />
        </div>
      )}

      <Card className="max-sm:[&>header]:flex-col" data-budget-vs-actual>
        <CardTitle
          hint={
            b.current
              ? b.elapsed
                ? `Mois en cours : ${pluriel(b.elapsed, "jour terminé", "jours terminés")} sur ${b.daysInMonth}. Réalisé et objectif à date s'arrêtent à hier.`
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
              l&apos;être. Avec la part habituelle, il manquerait environ{" "}
              {formatEUR(Money.of(b.purchasesGap.missingHt))} HT d&apos;achats (estimation).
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

      {single && (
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
              <div className="overflow-x-auto">
                <PhoneTable className={tableClass}>
                  <thead>
                    <tr>
                      <th>Indicateur</th>
                      <th className="text-right">Base</th>
                      <th className="text-right">Objectif calculé</th>
                    </tr>
                  </thead>
                  <tbody>
                    <HistRow
                      k="revenueHt"
                      label="Chiffre d'affaires HT"
                      base={preview.base.revenueHt && eur(preview.base.revenueHt)}
                      target={preview.targets.revenueHt && eur(preview.targets.revenueHt)}
                    />
                    <HistRow
                      k="covers"
                      label="Couverts"
                      base={preview.base.covers && Number(preview.base.covers).toLocaleString("fr-FR")}
                      target={preview.targets.covers === null ? null : preview.targets.covers.toLocaleString("fr-FR")}
                    />
                    <HistRow
                      k="chargesHt"
                      label="Charges d'exploitation HT"
                      base={preview.base.chargesHt && eur(preview.base.chargesHt)}
                      target={preview.targets.chargesHt && eur(preview.targets.chargesHt)}
                    />
                    <HistRow
                      k="foodCostPct"
                      label="Coût nourriture"
                      base={
                        preview.base.food &&
                        `${eur(preview.base.food)}${preview.targets.foodCostPct ? ` (${pctFr(preview.targets.foodCostPct)} du CA${preview.base.foodRevenueHt ? " nourriture" : ""})` : ""}`
                      }
                      target={preview.targets.foodCostPct && pctFr(preview.targets.foodCostPct)}
                    />
                    <HistRow
                      k="beverageCostPct"
                      label="Coût boissons"
                      base={
                        preview.base.beverage &&
                        `${eur(preview.base.beverage)}${preview.targets.beverageCostPct ? ` (${pctFr(preview.targets.beverageCostPct)} du CA${preview.base.drinksRevenueHt ? " boissons" : ""})` : ""}`
                      }
                      target={preview.targets.beverageCostPct && pctFr(preview.targets.beverageCostPct)}
                    />
                    <HistRow
                      k="laborCostPct"
                      label="Coût du personnel"
                      base={
                        preview.base.payroll &&
                        `${eur(preview.base.payroll)}${preview.targets.laborCostPct ? ` (${pctFr(preview.targets.laborCostPct)} du CA)` : ""}`
                      }
                      target={preview.targets.laborCostPct && pctFr(preview.targets.laborCostPct)}
                    />
                  </tbody>
                </PhoneTable>
              </div>
              {preview.targets.chargesHt && (
                <p className="text-xs text-muted">
                  Charges visées = charges fixes {eur(preview.targets.fixedChargesHt!)} + charges variables{" "}
                  {eur(preview.targets.variableChargesHt!)} (nourriture, boissons et salaires au même ratio que la
                  base).
                </p>
              )}
              {preview.targets.missing.length > 0 && (
                <Alert tone="info" title="Certaines valeurs n'ont pas de base : Donnée manquante.">
                  Sans ventes, couverts ou charges sur la période de base, ALTAIR ne calcule pas d&apos;objectif pour
                  cette ligne et garde la valeur déjà saisie.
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
                  Objectif jour par jour (
                  {preview.daysTotalHt ? `total ${eur(preview.daysTotalHt)}` : "Donnée manquante"}) — même jour de la
                  semaine il y a 364 jours, {signed(preview.growthPct)} %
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
      )}

      {goal.any && (
        <Card className="mt-6" data-budget-goal-year={goal.year}>
          <CardTitle hint="Le total de vos objectifs du mois. Le mois en cours compte seulement les jours terminés. Le réalisé est l'estimation d'ALTAIR.">
            Objectif de chiffre d&apos;affaires {goal.year}
          </CardTitle>
          <dl className="grid grid-cols-2 gap-4 text-sm lg:grid-cols-4">
            {(
              [
                ["Objectif de l'année", goal.target && eur(goal.target)],
                ["Objectif à hier", goal.targetToDate && eur(goal.targetToDate)],
                ["Réalisé estimé", goal.actual?.value ? eur(goal.actual.value) : null],
                ["Objectif atteint", goal.attainment && pctFr(goal.attainment)],
              ] as const
            ).map(([label, value]) => (
              <div key={label}>
                <dt className="text-muted">{label}</dt>
                <dd className="num mt-0.5 text-lg font-semibold">
                  {value ?? <span className="text-sm font-normal text-muted">Donnée manquante</span>}
                </dd>
              </div>
            ))}
          </dl>
          {goal.unknownMonths.length > 0 && (
            <p className="mt-3 text-sm text-warning" data-goal-unknown>
              Aucune vente connue en{" "}
              {goal.unknownMonths.map((m) => MONTHS[Number(m.slice(5, 7)) - 1]!.toLowerCase()).join(", ")} : le réalisé
              est incomplet, le pourcentage atteint n&apos;est pas calculé.
            </p>
          )}
          {goal.missingMonths.length > 0 && (
            <p className="mt-3 text-sm text-muted" data-goal-missing>
              Objectif à compléter :{" "}
              {goal.missingMonths.map((m) => MONTHS[Number(m.slice(5, 7)) - 1]!.toLowerCase()).join(", ")}.
            </p>
          )}
        </Card>
      )}

      {single && year ? (
        <Card className="mt-6" data-budget-year>
          <CardTitle
            hint={
              canEdit
                ? "Montants HT. Laissez une case vide s'il n'y a pas d'objectif ; videz toutes les cases d'un mois pour le retirer."
                : "Lecture seule : seule la direction modifie le budget."
            }
          >
            Objectifs {month.slice(0, 4)} — {single.name}
          </CardTitle>
          <div className="space-y-2">
            {year.map((y) => (
              <details
                key={y.month}
                open={y.month === month}
                className="rounded-xl border border-border bg-surface-2/60 px-4 py-3"
                data-budget-month={y.month}
              >
                <summary className="flex cursor-pointer flex-wrap items-center justify-between gap-2 text-sm">
                  <span className="font-medium">{monthLabel(y.month)}</span>
                  <span className="text-xs text-muted">
                    {y.budget
                      ? [
                          y.budget.revenueHt && `CA ${eur(y.budget.revenueHt)}`,
                          y.budget.covers !== null && `${y.budget.covers} couverts`,
                          y.budget.foodCostPct && `nourriture ${pctFr(input(y.budget.foodCostPct))}`,
                        ]
                          .filter(Boolean)
                          .join(" · ") || "Objectif partiel"
                      : "Aucun objectif"}
                  </span>
                </summary>
                {canEdit ? (
                  <ActionForm
                    action={saveBudgetAction}
                    hidden={{ establishmentId: single.id, month: y.month }}
                    submit="Enregistrer"
                    className="mt-3 space-y-3"
                  >
                    <OpenedSince />
                    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
                      <div>
                        <Label htmlFor={`rv-${y.month}`}>CA HT (€)</Label>
                        <Input
                          id={`rv-${y.month}`}
                          name="revenueHt"
                          inputMode="decimal"
                          defaultValue={input(y.budget?.revenueHt)}
                          placeholder="ex. 85 000"
                        />
                      </div>
                      <div>
                        <Label htmlFor={`cv-${y.month}`}>Couverts</Label>
                        <Input
                          id={`cv-${y.month}`}
                          name="covers"
                          inputMode="numeric"
                          defaultValue={input(y.budget?.covers)}
                        />
                      </div>
                      <div>
                        <Label htmlFor={`ch-${y.month}`}>Charges HT (€)</Label>
                        <Input
                          id={`ch-${y.month}`}
                          name="chargesHt"
                          inputMode="decimal"
                          defaultValue={input(y.budget?.chargesHt)}
                        />
                      </div>
                      <div>
                        <Label htmlFor={`fc-${y.month}`}>Coût nourriture (%)</Label>
                        <Input
                          id={`fc-${y.month}`}
                          name="foodCostPct"
                          inputMode="decimal"
                          defaultValue={input(y.budget?.foodCostPct)}
                          placeholder="ex. 28"
                        />
                      </div>
                      <div>
                        <Label htmlFor={`bc-${y.month}`}>Coût boissons (%)</Label>
                        <Input
                          id={`bc-${y.month}`}
                          name="beverageCostPct"
                          inputMode="decimal"
                          defaultValue={input(y.budget?.beverageCostPct)}
                        />
                      </div>
                      <div>
                        <Label htmlFor={`lc-${y.month}`}>Coût du personnel (%)</Label>
                        <Input
                          id={`lc-${y.month}`}
                          name="laborCostPct"
                          inputMode="decimal"
                          defaultValue={input(y.budget?.laborCostPct)}
                        />
                      </div>
                    </div>
                    {y.month.slice(5) !== "12" && (
                      <label className="flex items-center gap-2 text-xs text-muted">
                        <input type="checkbox" name="untilDecember" value="1" className="h-4 w-4" />
                        Appliquer aussi aux mois suivants jusqu&apos;en décembre
                      </label>
                    )}
                  </ActionForm>
                ) : null}
              </details>
            ))}
          </div>
        </Card>
      ) : (
        <Card className="mt-6">
          <CardTitle>Objectifs par établissement</CardTitle>
          <ul className="flex flex-wrap gap-2 text-sm">
            {scope.establishments.map((e) => (
              <li key={e.id}>
                <Link
                  href={`/finance/budget?m=${month}&e=${e.id}`}
                  className="inline-flex h-10 items-center rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-4"
                >
                  {e.name}
                </Link>
              </li>
            ))}
          </ul>
        </Card>
      )}
    </>
  );
}
