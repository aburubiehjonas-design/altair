import { FirstFigures } from "@/components/finance/first-figures";
import { todayParis } from "@/lib/web/scope";
import { LateSalesAlert } from "@/components/finance/late-sales";
import { UninvoicedAlert } from "@/components/finance/uninvoiced-alert";
import { salesArrivals } from "@/lib/services/finance/forecast";
import { PHONE_ROWS } from "@/components/ui/phone-cards";
import { InvoiceLink } from "@/components/purchasing/invoice-link";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import { PhoneTable } from "@/components/ui/phone-table";
import { FormPending } from "@/components/ui/form-pending";
import Link from "next/link";
import type { Metadata } from "next";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { revenueSplit } from "@/lib/services/team/my-money";
import { getOperatingResult, getSalesMetrics } from "@/lib/services/steering/reporting";
import { SalesVolumeError } from "@/lib/services/finance/sales";
import { doubleCountFlags, listExpenses } from "@/lib/services/finance/expenses";
import {
  COGS_METHOD_LABEL,
  EXPENSE_CATEGORIES,
  costOnSide,
  Money,
  fmtPayrollHours,
  formatEUR,
  allMissing,
} from "@/lib/finance";
import { Alert, Badge, Card, CardTitle, PageHeader, buttonClass, tableClass } from "@/components/ui/primitives";
import { PhoneFold } from "@/components/ui/phone-fold";
import { FigureCard, StatusBadge, formatFigure } from "@/components/finance/figure";
import { SalesBreakdownCard } from "@/components/finance/sales-breakdown";
import { ScopeFilter } from "@/components/shell/period-filter";
import { loadScope } from "../../scope-data";
import { resultDoubleCountAction } from "./actions";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Résultat opérationnel estimé" };

export default async function ResultPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("finance.view");
  const central = isCentralPurchasing(s.user);
  const scope = await loadScope(s.ctx, await searchParams);
  const canSales = hasPermission(s.ctx, "sales.view");
  const canExpenses = hasPermission(s.ctx, "expenses.view");
  const canDecide = hasPermission(s.ctx, "expenses.create");
  const canStock = hasPermission(s.ctx, "stock.view");
  const canTeam = hasPermission(s.ctx, "team.view");
  const canPayrollSettings = hasPermission(s.ctx, "budget.manage");
  const [r, salesOrVolume, flags, expenses, split, arrivals] = await Promise.all([
    getOperatingResult(s.ctx, scope.establishmentIds, scope.period),
    // Période trop volumineuse pour le détail ligne à ligne (TEC-001) : message, le résultat reste calculé en base.
    canSales
      ? getSalesMetrics(s.ctx, scope.establishmentIds, scope.period).catch((e: unknown) => {
          if (e instanceof SalesVolumeError) return e.message;
          throw e;
        })
      : null,
    canExpenses ? doubleCountFlags(s.ctx, scope.establishmentIds, scope.period) : null,
    canExpenses ? listExpenses(s.ctx, scope.establishmentIds, scope.period) : [],
    revenueSplit(s.ctx, scope.establishmentIds, scope.period),
    salesArrivals(s.ctx, scope.establishmentIds, scope.period, todayParis()),
  ]);
  const sales = typeof salesOrVolume === "string" ? null : salesOrVolume;
  const volumeNotice = typeof salesOrVolume === "string" ? salesOrVolume : null;
  const estName = new Map(scope.establishments.map((e) => [e.id, e.name]));
  const expenseLabel = new Map(expenses.map((e) => [e.id, e.label]));
  const flagged = flags ? [...flags.values()] : [];
  const rows = EXPENSE_CATEGORIES.map((c) => ({ ...c, line: r.chargesByCategory.find((x) => x.category === c.code) }));
  const cogsRows = rows.filter((c) => c.group === "cost_of_goods");
  const otherRows = rows.filter((c) => c.group !== "cost_of_goods");
  const revenue = r.revenueHt.value ? Money.of(r.revenueHt.value) : null;
  const pctOf = (amount: Money | null) =>
    amount && revenue && !revenue.isZero()
      ? amount.div(revenue.amount).mul(100).round().toFixed().replace(".", ",") + " %"
      : "—";
  const payrollInjected = r.payrollMethod.detail.some((d) => d.injected);
  const empName = new Map((r.payrollDetail ?? []).map((d) => [d.employeeId, d.name ?? "Salarié"]));
  const methodTone =
    r.cogsMethod.method === "purchases" ||
    r.cogsMethod.detail.some((d) => d.warnings.length || d.fallbackCategories.length)
      ? "warning"
      : "info";

  // Rien de connu, ni montant ni heure à valider : un encadré remplace la page (C19-229).
  const empty =
    allMissing([r.revenueHt, r.chargesHt, r.costOfGoods, r.payrollGross, r.payrollLoaded, r.payrollChargesHt]) &&
    !expenses.length &&
    !r.payrollOverlaps.length &&
    !flagged.length &&
    !volumeNotice &&
    r.payrollMethod.detail.every(
      (d) =>
        !d.confidential &&
        !d.missingRate.length &&
        Object.values(d.hours).every((m) => m === 0) &&
        d.draftMinutes === 0 &&
        d.pendingClock === 0,
    );

  const catRow = (c: (typeof rows)[number]) => {
    const amount = c.line ? Money.of(c.line.amountHt) : null;
    return (
      <tr key={c.code}>
        <td className="pl-6">
          {c.label}
          {c.line && <span className="ml-1 text-xs text-muted">({c.line.entries})</span>}
          {c.code === "payroll" && payrollInjected && (
            <span className="block text-xs text-muted">
              dont masse salariale chargée estimée (
              {r.payrollLoaded.value
                ? formatEUR(Money.of(r.payrollLoaded.value))
                : r.payrollMethod.detail.some((d) => d.confidential)
                  ? "montant non communiqué"
                  : "Donnée manquante"}
              ), coefficient à valider par l&apos;expert-comptable
            </span>
          )}
        </td>
        <td data-label="Montant HT" className="num text-right">
          {amount
            ? amount.isNegative()
              ? `+${formatEUR(amount.negate())}`
              : `−${formatEUR(amount)}`
            : "Donnée manquante"}
        </td>
        <td data-label="% du CA HT" className="num text-right text-muted">
          {pctOf(amount)}
        </td>
        <td data-label="Statut">{c.line ? <StatusBadge status="estimated" /> : <StatusBadge status="missing" />}</td>
      </tr>
    );
  };

  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Finance"
        title="Résultat opérationnel estimé"
        description="Ce que le restaurant gagne sur la période : les ventes hors taxes, moins le coût des produits et les charges, comptées au jour près. Avec deux inventaires validés, le coût des produits tient compte du stock. C'est une estimation : le résultat comptable vient de Pennylane."
        actions={
          <ScopeFilter
            action="/finance/resultat"
            establishments={scope.establishments}
            selected={scope.selection}
            from={scope.period.from}
            to={scope.period.to}
          />
        }
      />
      {scope.error && (
        <div className="mb-4">
          <Alert tone="warning" title={scope.error} />
        </div>
      )}
      <LateSalesAlert
        {...arrivals}
        fromBooks={r.revenueFromBooks === "all"}
        names={
          new Map(scope.establishments.filter((e) => scope.establishmentIds.includes(e.id)).map((e) => [e.id, e.name]))
        }
      />
      <UninvoicedAlert warnings={r.operatingResult.warnings} />
      {volumeNotice && (
        <div className="mb-4" data-sales-volume>
          <Alert tone="info" title="Indicateurs de ventes détaillés non affichés">
            {volumeNotice}
          </Alert>
        </div>
      )}
      {empty ? (
        <FirstFigures />
      ) : (
        <>
          <div className="grid items-start grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-3">
            <FigureCard compact figure={r.revenueHt} />
            <FigureCard compact figure={r.chargesHt} />
            <FigureCard compact figure={r.operatingResult} emphasis />
          </div>
          <div className="mt-4 grid items-start grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-3">
            <FigureCard compact figure={r.costOfGoods} />
            <FigureCard compact figure={r.grossMargin} />
            <FigureCard compact figure={r.grossMarginRate} />
          </div>

          <section
            className="mt-4"
            aria-label="Méthode du coût des marchandises"
            data-cogs-method={r.cogsMethod.method}
          >
            <Alert
              tone={methodTone}
              title={
                r.cogsMethod.detail.length === 1
                  ? "Méthode du coût des marchandises"
                  : `Méthode du coût des marchandises : ${r.cogsMethod.label}`
              }
            >
              <ul className="list-disc space-y-1 pl-4">
                {r.cogsMethod.detail.map((d) => (
                  <li key={d.establishmentId}>
                    {scope.establishmentIds.length > 1 && <strong>{estName.get(d.establishmentId)} : </strong>}
                    {d.reason}
                    {d.inventories.length > 1 &&
                      (canStock ? (
                        <>
                          {" "}
                          ·{" "}
                          <Link
                            className="text-accent hover:underline"
                            href={`/stocks/inventaires?debut=${d.inventories[0]!.id}&fin=${d.inventories[d.inventories.length - 1]!.id}`}
                          >
                            Voir le calcul dans Stocks
                          </Link>
                        </>
                      ) : null)}
                    {d.fallbackCategories.map((f) => (
                      <span key={f.category} className="block text-xs">
                        {f.reason}.
                      </span>
                    ))}
                    {[...new Set(d.warnings)].map((w) => (
                      <span key={w} className="block text-xs text-warning">
                        {w}
                      </span>
                    ))}
                  </li>
                ))}
              </ul>
            </Alert>
          </section>

          <section className="mt-6" aria-label="Masse salariale estimée" data-section="payroll">
            <div className="grid items-start grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-2 lg:grid-cols-4">
              <FigureCard compact figure={r.payrollGross} />
              <FigureCard compact figure={r.payrollLoaded} />
              <FigureCard compact figure={r.payrollChargesHt} />
              <FigureCard compact figure={r.laborCostRatio} />
            </div>
            {r.payrollLoaded.value === null && r.payrollChargesHt.value !== null && (
              <p className="mt-2 text-xs text-muted" data-payroll-source="charges">
                Pas de masse salariale estimée par les heures sur la période (aucun planning ni pointage valorisé) : le
                coût du personnel ({r.laborCostRatio.value ? `${r.laborCostRatio.value.replace(".", ",")} %` : "—"} du
                CA) est calculé sur les charges « salaires et cotisations » (
                {formatEUR(Money.of(r.payrollChargesHt.value))}), saisies ou lues dans Pennylane.
              </p>
            )}
            <div className="mt-4">
              <Alert
                tone={
                  payrollInjected && r.payrollMethod.detail.every((d) => d.reliability !== "low") ? "info" : "warning"
                }
                title="Méthode de la masse salariale"
              >
                <p className="mb-2 text-xs">
                  {r.payrollMethod.label.replace(/\.$/, "")}. Estimation de gestion : ne remplace ni les bulletins de
                  paie (cabinet de paie / expert-comptable) ni la comptabilité Pennylane.
                </p>
                <ul className="list-disc space-y-2 pl-4">
                  {r.payrollMethod.detail.map((d) => (
                    <li key={d.establishmentId} data-payroll-est={d.establishmentId}>
                      {scope.establishmentIds.length > 1 && <strong>{estName.get(d.establishmentId)} : </strong>}
                      {d.confidential ? (
                        <>
                          Heures et montants non communiqués : moins de deux salariés ont des heures valorisées, ils
                          révéleraient un salaire individuel (droit « Équipe » requis).
                        </>
                      ) : (
                        <>
                          Heures retenues : {fmtPayrollHours(d.hours.validated)} validées,{" "}
                          {fmtPayrollHours(d.hours.clock)} pointées, {fmtPayrollHours(d.hours.planning)} au planning
                          publié.
                        </>
                      )}
                      {d.draftMinutes > 0 && (
                        <span className="block text-xs">
                          {fmtPayrollHours(d.draftMinutes)} planifiées dans une semaine non publiée : non comptées.
                        </span>
                      )}
                      {d.pendingClock > 0 && (
                        <span className="block text-xs text-warning">
                          {pluriel(d.pendingClock, "pointage")} à valider ignoré{d.pendingClock > 1 ? "s" : ""}.
                        </span>
                      )}
                      {d.missingRate.length > 0 && (
                        <span className="block text-xs text-warning">
                          Sans taux horaire (Donnée manquante) :{" "}
                          {empName.size
                            ? d.missingRate
                                .map((m) => `${empName.get(m.employeeId) ?? "Salarié"} (${fmtPayrollHours(m.minutes)})`)
                                .join(", ")
                            : `${pluriel(d.missingRate.length, "salarié")}`}
                          .
                        </span>
                      )}
                      {d.coefficient.value !== null ? (
                        <span className="block text-xs">
                          Coefficient de charges patronales : {d.coefficient.value.replace(".", ",")} % — à valider par
                          l&apos;expert-comptable{d.chargeRate?.sourceNote ? ` (${d.chargeRate.sourceNote})` : ""}.
                        </span>
                      ) : (
                        <span className="block text-xs text-warning">
                          Coefficient de charges patronales : Donnée manquante — à renseigner
                          {canPayrollSettings && (
                            <>
                              {" "}
                              dans{" "}
                              <Link
                                className="text-accent hover:underline"
                                href={`/finance/masse-salariale?e=${d.establishmentId}`}
                              >
                                Finance › Masse salariale
                              </Link>
                            </>
                          )}
                          .
                        </span>
                      )}
                      {d.overtime.complementary + d.overtime.ot10 + d.overtime.ot20 + d.overtime.ot50 > 0 && (
                        <span className="block text-xs">
                          Heures majorées (valorisées) :{" "}
                          {[
                            d.overtime.comp10 && `${fmtPayrollHours(d.overtime.comp10)} complémentaires à +10 %`,
                            d.overtime.comp25 && `${fmtPayrollHours(d.overtime.comp25)} complémentaires à +25 %`,
                            d.overtime.ot10 && `${fmtPayrollHours(d.overtime.ot10)} à +10 %`,
                            d.overtime.ot20 && `${fmtPayrollHours(d.overtime.ot20)} à +20 %`,
                            d.overtime.ot50 && `${fmtPayrollHours(d.overtime.ot50)} à +50 %`,
                          ]
                            .filter(Boolean)
                            .join(", ")}
                          .
                        </span>
                      )}
                      {d.replacedDays.length > 0 && (
                        <span className="block text-xs">
                          {pluriel(d.replacedDays.length, "jour remplacé")} par une charge « salaires et cotisations »
                          saisie.
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </Alert>
            </div>
            {r.payrollDetail && r.payrollDetail.length > 0 && (
              <details
                className="mt-4 rounded-xl border border-border bg-surface-2/60 px-4 py-3"
                data-section="payroll-detail"
              >
                <summary className="cursor-pointer text-sm font-medium">
                  Détail par salarié (brut des heures seules, hors majorations, primes, congés payés et charges)
                </summary>
                <div className="mt-2 overflow-x-auto">
                  <PhoneTable className={tableClass}>
                    <thead>
                      <tr>
                        <th>Salarié</th>
                        {scope.establishmentIds.length > 1 && <th>Établissement</th>}
                        <th className="text-right">Heures</th>
                        <th className="text-right">Brut estimé</th>
                        <th>Taux</th>
                      </tr>
                    </thead>
                    <tbody>
                      {r.payrollDetail.map((d) => (
                        <tr key={`${d.establishmentId}-${d.employeeId}`}>
                          <td>{d.name ?? "Salarié"}</td>
                          {scope.establishmentIds.length > 1 && (
                            <td className="text-xs">{estName.get(d.establishmentId)}</td>
                          )}
                          <td className="num text-right">{fmtPayrollHours(d.minutes)}</td>
                          <td className="num text-right">
                            {d.grossHt ? formatEUR(Money.of(d.grossHt)) : "Donnée manquante"}
                            {d.missingMinutes > 0 && d.grossHt && (
                              <span className="block text-xs text-warning">
                                {fmtPayrollHours(d.missingMinutes)} sans taux
                              </span>
                            )}
                          </td>
                          <td className="text-xs">
                            {d.rateMethod === "hourly"
                              ? "Taux horaire du contrat"
                              : d.rateMethod === "monthly_converted"
                                ? "Salaire mensuel converti"
                                : "Donnée manquante"}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </PhoneTable>
                </div>
              </details>
            )}
          </section>

          {r.payrollOverlaps.length > 0 && (
            <Card className="mt-6" data-section="payroll-overlap">
              <CardTitle hint="Ces jours-là, vous avez saisi des salaires et ALTAIR les estime aussi. Par défaut, votre saisie remplace l'estimation. Une charge prévisionnelle ne compte que pour les semaines sans heures estimées ajoutées. Rien n'est supprimé et chaque choix est gardé.">
                Charges de personnel remplacées ou exclues
              </CardTitle>
              <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Tableau (défilement horizontal)">
                <PhoneTable className={tableClass}>
                  <thead>
                    <tr>
                      <th>Charge</th>
                      <th className="text-right">HT sur la période</th>
                      <th>Traitement</th>
                      {canDecide && (
                        <th>
                          <span className="sr-only">Actions</span>
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {r.payrollOverlaps.map((o) => (
                      <tr
                        key={o.expenseId}
                        data-overlap={
                          o.replaced ? "replaced" : o.partial ? "partial" : o.excluded ? "excluded" : "kept"
                        }
                      >
                        <td>
                          <p className="font-medium">{o.label ?? expenseLabel.get(o.expenseId) ?? "Charge"}</p>
                          <p className="text-xs text-muted">
                            Salaires et cotisations
                            {scope.establishmentIds.length > 1 ? ` · ${estName.get(o.establishmentId)}` : ""}
                          </p>
                        </td>
                        <td className="num text-right">{formatEUR(Money.of(o.amountHt))}</td>
                        <td className="text-xs">
                          {o.replaced ? (
                            <Badge tone="info">Remplace l&apos;estimation</Badge>
                          ) : o.partial ? (
                            <Badge tone="warning">Exclue sur les semaines estimées</Badge>
                          ) : o.excluded ? (
                            <Badge tone="warning">Exclue du résultat</Badge>
                          ) : o.decision === "keep" ? (
                            <Badge tone="info">S&apos;ajoute à l&apos;estimation</Badge>
                          ) : (
                            <Badge tone="info">Comptée (aucune estimation injectée)</Badge>
                          )}
                          <p className="mt-1 text-muted">{o.reason}</p>
                        </td>
                        {canDecide && (
                          <td className="whitespace-nowrap">
                            <form action={resultDoubleCountAction} className="flex flex-col gap-1">
                              <FormPending />
                              <input type="hidden" name="id" value={o.expenseId} />
                              {o.decision !== null && (
                                <button name="decision" value="" className={buttonClass("ghost", "sm")}>
                                  {o.status === "forecast"
                                    ? "Par défaut : l'estimation prime sur la prévision"
                                    : "La charge remplace l'estimation"}
                                </button>
                              )}
                              {o.decision !== "keep" && (
                                <button name="decision" value="keep" className={buttonClass("secondary", "sm")}>
                                  S&apos;ajoute à l&apos;estimation
                                </button>
                              )}
                              {o.decision !== "exclude" && (
                                <button name="decision" value="exclude" className={buttonClass("ghost", "sm")}>
                                  Exclure la charge
                                </button>
                              )}
                            </form>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </PhoneTable>
              </div>
            </Card>
          )}

          {r.missingCategories.length > 0 && (
            <div className="mt-4">
              <Alert tone="warning" title="Résultat incomplet">
                Aucune charge saisie pour :{" "}
                {r.missingCategories.map((c) => EXPENSE_CATEGORIES.find((x) => x.code === c)?.label).join(", ")}. Le
                résultat affiché est donc surestimé.
              </Alert>
            </div>
          )}
          <Card className="mt-6">
            <CardTitle hint="Montants hors taxes, comptés au jour près sur la période choisie.">
              Détail par catégorie
            </CardTitle>
            <PhoneFold label="Voir le tableau des catégories">
              <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Tableau (défilement horizontal)">
                {/* Tour 17 (v0.881) : au téléphone, une carte par poste (la colonne Statut était hors de l'écran). */}
                <table
                  className={`${tableClass} ${PHONE_ROWS} max-md:[&_td:first-child]:block max-md:[&_td:first-child]:pl-0`}
                >
                  <thead>
                    <tr>
                      <th>Poste</th>
                      <th className="text-right">Montant HT</th>
                      <th className="text-right">% du CA HT</th>
                      <th>Statut</th>
                    </tr>
                  </thead>
                  <tbody>
                    <tr className="font-semibold">
                      <td>Chiffre d&apos;affaires HT</td>
                      <td data-label="Montant HT" className="num text-right">
                        {r.revenueHt.value ? formatEUR(Money.of(r.revenueHt.value)) : "Donnée manquante"}
                      </td>
                      <td data-label="% du CA HT" className="num text-right">
                        {r.revenueHt.value ? "100,00 %" : "—"}
                      </td>
                      <td data-label="Statut">
                        <StatusBadge status={r.revenueHt.status} />
                      </td>
                    </tr>
                    <tr>
                      <td className="text-xs text-muted" colSpan={4}>
                        Coût des marchandises — {COGS_METHOD_LABEL[r.cogsMethod.method]}
                      </td>
                    </tr>
                    {cogsRows.map(catRow)}
                    <tr className="font-semibold" data-row="gross-margin">
                      <td>Marge brute estimée</td>
                      <td data-label="Montant HT" className="num text-right">
                        {r.grossMargin.value ? formatEUR(Money.of(r.grossMargin.value)) : "Donnée manquante"}
                      </td>
                      <td data-label="% du CA HT" className="num text-right">
                        {r.grossMarginRate.value ? r.grossMarginRate.value.replace(".", ",") + " %" : "—"}
                      </td>
                      <td data-label="Statut">
                        <StatusBadge status={r.grossMargin.status} />
                      </td>
                    </tr>
                    {otherRows.map(catRow)}
                    <tr className="font-semibold">
                      <td>Résultat opérationnel estimé</td>
                      <td data-label="Montant HT" className="num text-right">
                        {r.operatingResult.value ? formatEUR(Money.of(r.operatingResult.value)) : "Donnée manquante"}
                      </td>
                      <td data-label="% du CA HT" className="num text-right">
                        {r.operatingMargin.value ? r.operatingMargin.value.replace(".", ",") + " %" : "—"}
                      </td>
                      <td data-label="Statut">
                        <StatusBadge status={r.operatingResult.status} />
                      </td>
                    </tr>
                  </tbody>
                </table>
              </div>
            </PhoneFold>
          </Card>

          {flagged.length > 0 && (
            <Card className="mt-6" data-section="double-count">
              <CardTitle hint="Ces charges ressemblent à des factures d'achat déjà comptées. Pour ne pas compter deux fois, ALTAIR les laisse de côté tant que vous ne les avez pas gardées. Rien n'est supprimé : celles que vous gardez portent le badge « Conservée ».">
                Charges suspectes de double comptage
              </CardTitle>
              <div className="overflow-x-auto" tabIndex={0} role="region" aria-label="Tableau (défilement horizontal)">
                <PhoneTable className={tableClass}>
                  <thead>
                    <tr>
                      <th>Charge</th>
                      <th className="text-right">HT sur la période</th>
                      <th>Factures concernées</th>
                      <th>Recoupement</th>
                      <th>Traitement</th>
                      {canDecide && (
                        <th>
                          <span className="sr-only">Actions</span>
                        </th>
                      )}
                    </tr>
                  </thead>
                  <tbody>
                    {flagged.map((f) => (
                      <tr key={f.expenseId} data-flag={f.excluded ? "excluded" : "kept"}>
                        <td>
                          <p className="font-medium">{expenseLabel.get(f.expenseId) ?? "Charge"}</p>
                          <p className="text-xs text-muted">
                            {EXPENSE_CATEGORIES.find((c) => c.code === f.category)?.label}
                            {scope.establishmentIds.length > 1 ? ` · ${estName.get(f.establishmentId)}` : ""}
                          </p>
                        </td>
                        <td className="num text-right">{formatEUR(Money.of(f.amountHt))}</td>
                        <td className="text-xs">
                          {f.invoiceIds.map((id, i) => (
                            <span key={id}>
                              {i > 0 && ", "}
                              <InvoiceLink id={id} central={central}>
                                facture {i + 1}
                              </InvoiceLink>
                            </span>
                          ))}
                        </td>
                        <td>
                          <Badge tone={f.confidence === "certain" ? "danger" : "warning"}>
                            {f.confidence === "certain" ? "Certain" : "Probable"}
                          </Badge>
                        </td>
                        <td className="text-xs">
                          {f.excluded ? (
                            <Badge tone="warning">Exclue du résultat</Badge>
                          ) : (
                            <Badge tone="info">Conservée</Badge>
                          )}
                          <p className="mt-1 text-muted">{f.reason}</p>
                        </td>
                        {canDecide && (
                          <td className="whitespace-nowrap">
                            <form action={resultDoubleCountAction} className="flex gap-1">
                              <FormPending />
                              <input type="hidden" name="id" value={f.expenseId} />
                              {f.excluded && (
                                <button name="decision" value="keep" className={buttonClass("secondary", "sm")}>
                                  Garder
                                </button>
                              )}
                              {(!f.excluded || f.decision !== "exclude") && (
                                <button name="decision" value="exclude" className={buttonClass("ghost", "sm")}>
                                  {f.excluded ? "Confirmer l'exclusion" : "Exclure"}
                                </button>
                              )}
                            </form>
                          </td>
                        )}
                      </tr>
                    ))}
                  </tbody>
                </PhoneTable>
              </div>
            </Card>
          )}

          <div className="mt-6 grid items-start grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-2 xl:grid-cols-4">
            <FigureCard compact figure={costOnSide(r, split, "food")} />
            <FigureCard compact figure={costOnSide(r, split, "beverage")} />
            <FigureCard compact figure={r.laborCostRatio} />
            <FigureCard compact figure={r.primeCostRatio} />
          </div>

          {sales && (
            <section className="mt-8 space-y-4" aria-label="Ventes">
              <h2 className="flex flex-wrap items-center justify-between gap-2 text-lead font-bold text-fg">
                Ventes
                <Link
                  href={`/ventes/analyse?${new URLSearchParams({ e: scope.selection, from: scope.period.from, to: scope.period.to })}`}
                  className={buttonClass("secondary", "sm")}
                >
                  Ventes détaillées (produits, heures, serveurs, tickets)
                </Link>
              </h2>
              <PhoneFold label="Tickets, TVA et détail des ventes">
                <div className="grid items-start grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-2 xl:grid-cols-4">
                  <FigureCard compact figure={sales.tickets} />
                  <FigureCard compact figure={sales.averageTicketTtc} />
                  <FigureCard compact figure={sales.averageTicketHt} />
                  <FigureCard compact figure={sales.vatCollected} />
                </div>
                <div className="grid gap-4 xl:grid-cols-2">
                  <Card>
                    <CardTitle hint="Recalculée ligne à ligne depuis les ventes importées : contrôle de gestion, pas la déclaration de TVA.">
                      TVA collectée par taux
                    </CardTitle>
                    {sales.vatByRate.length === 0 ? (
                      <p className="text-sm text-muted">Donnée manquante : aucune vente importée sur la période.</p>
                    ) : (
                      <div
                        className="overflow-x-auto"
                        tabIndex={0}
                        role="region"
                        aria-label="Tableau (défilement horizontal)"
                      >
                        <PhoneTable className={tableClass}>
                          <thead>
                            <tr>
                              <th>Taux</th>
                              <th className="text-right">HT</th>
                              <th className="text-right">TVA</th>
                              <th className="text-right">TTC</th>
                            </tr>
                          </thead>
                          <tbody>
                            {sales.vatByRate.map((v) => (
                              <tr key={v.rate}>
                                <td>{v.label}</td>
                                <td className="num text-right">{formatFigure(v.ht)}</td>
                                <td className="num text-right">{formatFigure(v.vat)}</td>
                                <td className="num text-right">{formatFigure(v.ttc)}</td>
                              </tr>
                            ))}
                          </tbody>
                        </PhoneTable>
                      </div>
                    )}
                  </Card>
                  <Card>
                    <CardTitle
                      hint={
                        sales.paymentCoverage.value
                          ? `${sales.paymentCoverage.value.replace(".", ",")} % des lignes portent un mode de paiement.`
                          : undefined
                      }
                    >
                      Répartition par mode de paiement
                    </CardTitle>
                    {sales.paymentSplit.length === 0 ? (
                      <p className="text-sm text-muted">
                        Donnée manquante :{" "}
                        {sales.paymentCoverage.warnings[0] ?? "aucun mode de paiement dans les ventes importées."}
                      </p>
                    ) : (
                      <div
                        className="overflow-x-auto"
                        tabIndex={0}
                        role="region"
                        aria-label="Tableau (défilement horizontal)"
                      >
                        <PhoneTable className={tableClass}>
                          <thead>
                            <tr>
                              <th>Mode</th>
                              <th className="text-right">Encaissé TTC</th>
                              <th className="text-right">Part</th>
                            </tr>
                          </thead>
                          <tbody>
                            {sales.paymentSplit.map((p) => (
                              <tr key={p.method}>
                                <td>{p.method}</td>
                                <td className="num text-right">{formatFigure(p.ttc)}</td>
                                <td className="num text-right">
                                  {p.sharePct.value === null ? "Donnée manquante" : formatFigure(p.sharePct)}
                                </td>
                              </tr>
                            ))}
                          </tbody>
                        </PhoneTable>
                        {sales.paymentSingleMethodLimit && (
                          <p className="mt-2 text-xs text-muted">
                            Un ticket payé avec plusieurs moyens de paiement n&apos;est pas représentable dans le format
                            simple (un mode par ligne) : importez au format détaillé avec des lignes de paiement.
                          </p>
                        )}
                      </div>
                    )}
                  </Card>
                </div>
                <div className="grid items-start grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-2 xl:grid-cols-3">
                  <FigureCard compact figure={sales.discountsTtc} />
                  <FigureCard compact figure={sales.compsTtc} />
                  <FigureCard compact figure={sales.discountRatePct} />
                </div>
                <div className="grid items-start gap-4 xl:grid-cols-2">
                  <SalesBreakdownCard
                    title="Ventes par famille"
                    firstColumn="Famille"
                    breakdown={sales.byFamily}
                    testId="family"
                  />
                  <SalesBreakdownCard
                    title="Ventes par catégorie"
                    firstColumn="Catégorie"
                    breakdown={sales.byCategory}
                    testId="category"
                  />
                  <SalesBreakdownCard
                    title="Ventes par service"
                    firstColumn="Service"
                    breakdown={sales.byService}
                    testId="service"
                  />
                  <SalesBreakdownCard
                    title="Ventes par heure"
                    firstColumn="Heure"
                    breakdown={sales.byHour}
                    bars
                    testId="hour"
                  />
                  <SalesBreakdownCard
                    title="Ventes par canal"
                    firstColumn="Canal"
                    breakdown={sales.byChannel}
                    testId="channel"
                  />
                  {canTeam && (
                    <SalesBreakdownCard
                      title="Ventes par serveur"
                      firstColumn="Serveur"
                      breakdown={sales.byServer}
                      testId="server"
                    />
                  )}
                </div>
                <SalesBreakdownCard
                  title="20 premiers produits (CA HT)"
                  firstColumn="Produit"
                  breakdown={sales.topProducts}
                  testId="products"
                />
                {sales.unavailable.length > 0 && (
                  <Card>
                    <CardTitle hint="Ces informations ne figurent pas dans les ventes importées sur la période : rien n'est calculé ni inventé.">
                      Non disponible dans les ventes importées
                    </CardTitle>
                    <ul className="grid gap-2 sm:grid-cols-2 xl:grid-cols-3">
                      {sales.unavailable.map((u) => (
                        <li
                          key={u.key}
                          className="rounded-xl border border-dashed border-border-strong bg-surface/60 p-4 text-sm"
                          data-unavailable={u.key}
                        >
                          <p className="font-medium">{u.label}</p>
                          <p className="mt-1">
                            <StatusBadge status="missing" />
                          </p>
                          <p className="mt-1 text-xs text-muted">{u.reason}</p>
                        </li>
                      ))}
                    </ul>
                  </Card>
                )}
              </PhoneFold>
            </section>
          )}
        </>
      )}
    </>
  );
}
