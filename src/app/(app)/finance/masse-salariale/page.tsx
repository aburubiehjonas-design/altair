import { PhoneTable } from "@/components/ui/phone-table";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { getPayrollParameters } from "@/lib/services/team/payroll-cost";
import { getPayrollTracking, PayrollTrackingError } from "@/lib/services/team/payroll-tracking";
import { listPayrollBonuses } from "@/lib/services/team/payroll-bonuses";
import { listEmployees } from "@/lib/services/team/team-lecture";
import { getOperatingResult } from "@/lib/services/steering/reporting";
import { Alert, Card, CardTitle, Input, PageHeader, Select, tableClass } from "@/components/ui/primitives";
import { salesArrivals } from "@/lib/services/finance/forecast";
import { LateSalesAlert } from "@/components/finance/late-sales";
import { FigureCard, formatFigure } from "@/components/finance/figure";
import { PayrollTrackingView } from "@/components/finance/payroll-tracking-view";
import { PayrollSettings } from "@/components/finance/payroll-settings";
import type { Figure } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { payrollPeriod, periodToDate } from "@/lib/web/payroll-period";
import { loadScope } from "../../scope-data";
import { SubmitOnChange } from "@/components/ui/submit-on-change";

export const metadata: Metadata = { title: "Masse salariale" };
/** Tablette en portrait : colonnes resserrées, « % CA prévu » sortait de l'écran (audit 23/12). */
const TABLET_TIGHT = "md:max-xl:[&_td]:px-1.5 md:max-xl:[&_th]:px-1.5";
const fr = (iso: string) => iso.split("-").reverse().join("/");
const fig = (f: Figure | undefined) => (!f || f.value === null ? "Donnée manquante" : formatFigure(f));

export default async function PayrollSettingsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("finance.view");
  // Audit 100/100 C-10 : « Tous les établissements » comme sur les autres pages Finance (vue d'ensemble ;
  // le détail et le coefficient restent par établissement).
  // Par défaut un établissement (détail jour par jour) ; « Tous » seulement quand on le choisit.
  const sp0 = await searchParams;
  const scope = await loadScope(s.ctx, sp0, { allowAll: sp0.e === "all" });
  const all = scope.selection === "all" && scope.establishments.length > 1;
  const est = all
    ? null
    : (scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0] ?? null);
  const canEdit = hasPermission(s.ctx, "budget.manage");
  const today = todayParis();
  const sp = await searchParams;
  const { period, presets } = payrollPeriod(sp, today);
  const canBonus = hasPermission(s.ctx, "team.sensitive") && hasPermission(s.ctx, "team.view");
  // Audit 100/100 C-04 : les salaires et cotisations lus dans les charges (saisies ou Pennylane), le même chiffre
  // que Mon argent et Résultat, s'affichent même sans coefficient ; aucun taux n'est jamais inventé.
  // C19-005 : arrêté à aujourd'hui, comme Mon argent. Le mois entier de charges rapporté au CA des seuls jours passés
  // gonflait le « Coût du personnel » (49 % au lieu de 37 % le 23 du mois).
  const booksPeriod = periodToDate(period, today);
  // Lu en même temps que le suivi : les deux ne dépendent pas l'un de l'autre.
  const booksRead =
    scope.establishmentIds.length && booksPeriod
      ? getOperatingResult(s.ctx, est ? [est.id] : scope.establishmentIds, booksPeriod).catch((e: unknown) => {
          console.error("[masse salariale] charges illisibles", e);
          return null;
        })
      : Promise.resolve(null);
  // C19-142 : des ventes pas encore reçues gonflent « Coût du personnel » (charges du mois ÷ ventes reçues).
  const arrivalsRead =
    scope.establishmentIds.length && booksPeriod
      ? salesArrivals(s.ctx, est ? [est.id] : scope.establishmentIds, booksPeriod, today)
      : Promise.resolve({ late: [], holes: [], silent: [] });
  const [versions, tr, bonuses, people] = est
    ? await Promise.all([
        getPayrollParameters(s.ctx, est.id),
        getPayrollTracking(s.ctx, est.id, period, today).catch((e: unknown) => {
          if (e instanceof PayrollTrackingError) return e.message;
          throw e;
        }),
        // Lecture en échec : « Donnée manquante », jamais « aucune prime » (TEC-008).
        canBonus
          ? listPayrollBonuses(s.ctx, est.id, period).catch((e: unknown) => {
              console.error("[masse salariale] primes illisibles", e);
              return null;
            })
          : Promise.resolve([]),
        canBonus ? listEmployees(s.ctx, [est.id]) : Promise.resolve([]),
      ])
    : ([[], null, [], []] as const);
  const [books, arrivals] = await Promise.all([booksRead, arrivalsRead]);
  const t = typeof tr === "string" ? null : tr;
  const noCoefficient = est !== null && !versions.some((v) => v.employerChargePct !== null);
  const overview = all
    ? await Promise.all(
        scope.establishments.map(async (e) => {
          const [tr, params] = await Promise.all([
            getPayrollTracking(s.ctx, e.id, period, today).catch((err: unknown) => {
              if (err instanceof PayrollTrackingError) return null;
              throw err;
            }),
            getPayrollParameters(s.ctx, e.id),
          ]);
          return { e, tr, coef: params.some((v) => v.employerChargePct !== null) };
        }),
      )
    : [];

  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Finance"
        title="Masse salariale"
        description="Ce que coûte l'équipe, prévu au planning et réel d'après les heures validées ou pointées, comparé à vos ventes. Le calcul : heures × taux horaire brut, plus les charges patronales. C'est une estimation : les bulletins de paie et Pennylane restent la référence."
        actions={
          <form
            method="get"
            action="/finance/masse-salariale"
            className="flex flex-wrap items-end gap-2"
            aria-label="Choisir l'établissement et la période"
          >
            <div>
              <label htmlFor="ms-e" className="mb-1 block text-xs text-muted">
                Établissement
              </label>
              <Select id="ms-e" name="e" defaultValue={all ? "all" : est?.id} className="h-9 min-w-48 text-meta">
                {scope.establishments.length > 1 && <option value="all">Tous les établissements</option>}
                {scope.establishments.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label htmlFor="ms-du" className="mb-1 block text-xs text-muted">
                Du
              </label>
              <Input id="ms-du" name="from" type="date" defaultValue={period.from} className="h-9 text-meta" />
            </div>
            <div>
              <label htmlFor="ms-au" className="mb-1 block text-xs text-muted">
                Au
              </label>
              <Input id="ms-au" name="to" type="date" defaultValue={period.to} className="h-9 text-meta" />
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
      {books && (
        <section aria-label="Salaires et cotisations comptabilisés" className="mb-4" data-payroll-books>
          <div className="grid items-start grid-cols-2 gap-3 sm:gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <h2 className="sr-only">Chiffres clés</h2>

            <FigureCard compact figure={books.payrollChargesHt} />
            <FigureCard compact figure={books.laborCostRatio} lowerIsBetter />
          </div>
          <p className="mt-2 text-xs text-muted">
            Charges « salaires et cotisations »{" "}
            {booksPeriod && booksPeriod.to !== period.to
              ? `du ${fr(booksPeriod.from)} au ${fr(booksPeriod.to)}`
              : "de la période"}
            , saisies ou lues dans Pennylane : le même chiffre que Mon argent et Résultat. Le suivi ci-dessous part,
            lui, des heures du planning et de la pointeuse.
          </p>
        </section>
      )}
      {books && books.laborCostRatio.value !== null && (
        <LateSalesAlert
          {...arrivals}
          fromBooks={books.revenueFromBooks === "all"}
          names={new Map(scope.establishments.map((e) => [e.id, e.name]))}
          effect="le coût du personnel rapporté aux ventes est sans doute trop élevé"
          holesEffect="le coût du personnel rapporté aux ventes est trop élevé"
        />
      )}
      {noCoefficient && (
        <div className="mb-4" data-missing-coefficient>
          <Alert tone="warning" title="Il manque le taux de charges patronales de cet établissement">
            Sans lui, les montants « chargés » restent en « Donnée manquante » (le brut, lui, s&apos;affiche). Demandez
            le taux à votre expert-comptable ou cabinet de paie, puis renseignez-le une fois{" "}
            {canEdit ? (
              <a href="#ms-coef" className="text-accent underline underline-offset-2">
                dans « Nouvelle version », en bas de page
              </a>
            ) : (
              "(rôle direction)"
            )}
            . ALTAIR ne propose aucun taux par défaut.
          </Alert>
        </div>
      )}
      {all ? (
        <Card className="min-w-0 overflow-x-auto" data-payroll-overview>
          <CardTitle hint="Estimation par les heures : planning et pointeuse × taux horaire × (1 + charges patronales). Choisissez un établissement pour le détail jour par jour et le taux de charges.">
            Par établissement
          </CardTitle>
          <PhoneTable className={`${tableClass} ${TABLET_TIGHT}`}>
            <thead>
              <tr>
                <th>Établissement</th>
                <th className="text-right">Prévu chargé</th>
                <th className="text-right">Réel chargé</th>
                <th className="text-right">CA HT</th>
                <th className="text-right">Réel / CA</th>
              </tr>
            </thead>
            <tbody>
              {overview.map(({ e, tr, coef }) => (
                <tr key={e.id}>
                  <td>
                    <Link
                      href={`/finance/masse-salariale?e=${e.id}&from=${period.from}&to=${period.to}`}
                      className="font-medium text-accent hover:underline"
                    >
                      {e.name}
                    </Link>
                    {!coef && <span className="block text-xs text-warning">taux de charges à renseigner</span>}
                  </td>
                  <td className="num text-right">{fig(tr?.plannedLoaded)}</td>
                  <td className="num text-right">{fig(tr?.actualLoaded)}</td>
                  <td className="num text-right">{fig(tr?.salesHt)}</td>
                  <td className="num text-right">{fig(tr?.ratioActual)}</td>
                </tr>
              ))}
            </tbody>
          </PhoneTable>
        </Card>
      ) : !est ? (
        <Alert tone="info" title="Aucun établissement accessible." />
      ) : (
        <>
          <nav aria-label="Périodes rapides" className="mb-4 flex flex-wrap gap-2 text-xs">
            {presets.map((x) => (
              <Link
                key={x.key}
                href={`/finance/masse-salariale?e=${est.id}&p=${x.key}`}
                aria-current={x.from === period.from && x.to === period.to ? "true" : undefined}
                className={`inline-flex h-11 shrink-0 items-center gap-1.5 rounded-full border px-3.5 text-sm touch-manipulation lg:h-8 ${x.from === period.from && x.to === period.to ? "border-accent/40 bg-accent-soft font-semibold text-accent" : "border-border bg-surface font-medium text-muted hover:bg-surface-2 hover:text-fg"}`}
              >
                {x.label}
              </Link>
            ))}
          </nav>
          {typeof tr === "string" && <Alert tone="warning" title={tr} />}
          {t && <PayrollTrackingView t={t} est={est.id} period={period} today={today} />}

          <PayrollSettings
            est={est}
            versions={versions}
            bonuses={bonuses}
            people={people}
            canEdit={canEdit}
            canBonus={canBonus}
            period={period}
            today={today}
          />
        </>
      )}
    </>
  );
}
