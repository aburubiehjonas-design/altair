import { PhoneFold } from "@/components/ui/phone-fold";
import { pourquoiManque } from "@/lib/help/manques";
import { deMois } from "@/lib/home/dates";
import { MotsDuTableau } from "@/components/help/mots-du-tableau";
import { PhoneTable } from "@/components/ui/phone-table";
import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { profitability } from "@/lib/services/finance/forecast";
import { calendarForecast } from "@/lib/services/finance/forecast-calendar";
import { hasPermission } from "@/lib/auth/permissions";
import { SCHOOL_CALENDAR_CHECKED_ON, SCHOOL_CALENDAR_SOURCE } from "@/lib/forecast/calendar";
import { ActionForm } from "@/components/ui/action-form";
import { addForecastEventAction, deleteForecastEventAction } from "./actions";
import {
  FORECAST_DISCLAIMER,
  FinancialInputError,
  Money,
  addDays,
  formatEUR,
  type SimulationLevers,
  type SimulationLine,
  allMissing,
} from "@/lib/finance";
import { lateSalesNotice } from "@/lib/home/late-sales";
import { monthOf } from "@/lib/reports/period";
import {
  Alert,
  buttonClass,
  Card,
  CardTitle,
  Input,
  Label,
  PageHeader,
  Select,
  tableClass,
} from "@/components/ui/primitives";
import { FigureCard, FigureInline, StatusBadge, formatFigure } from "@/components/finance/figure";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../scope-data";
import { pluriel } from "@/lib/format/pluriel";
import { SubmitOnChange } from "@/components/ui/submit-on-change";
import { isCalendarDay } from "@/lib/format/date-heure";
import { isMonthKey, param } from "@/lib/web/params";

export const metadata: Metadata = { title: "Prévisions" };

const HORIZONS = [7, 14, 31] as const;
const MONTHS = [
  "janvier",
  "février",
  "mars",
  "avril",
  "mai",
  "juin",
  "juillet",
  "août",
  "septembre",
  "octobre",
  "novembre",
  "décembre",
];
const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const fmtDay = (d: string) => d.split("-").reverse().join("/");
const eur = (v: string | null) => (v === null ? "—" : formatEUR(Money.of(v)));
const str = param;
const LEVERS: { key: keyof SimulationLevers; param: string; label: string; hint: string; placeholder: string }[] = [
  { key: "pricePct", param: "p", label: "Prix de vente (%)", hint: "ex. 5 pour +5 %", placeholder: "0" },
  { key: "coversPct", param: "c", label: "Couverts (%)", hint: "ex. -10", placeholder: "0" },
  {
    key: "foodCostPct",
    param: "f",
    label: "Coût nourriture visé (%)",
    hint: "aliments + boissons ÷ CA HT",
    placeholder: "inchangé",
  },
  { key: "payrollPct", param: "s", label: "Masse salariale (%)", hint: "ex. 3", placeholder: "0" },
  {
    key: "fixedDeltaHt",
    param: "x",
    label: "Autres charges (€ HT sur le mois)",
    hint: "ex. -300 de loyer",
    placeholder: "0",
  },
];

function deltaText(l: SimulationLine): { text: string; tone: string } {
  if (l.delta === null) return { text: "—", tone: "text-muted" };
  const neg = l.delta.startsWith("-");
  const zero = /^-?0(\.0+)?$/.test(l.delta);
  const sign = neg ? "" : "+";
  const text =
    l.unit === "EUR"
      ? `${sign}${formatEUR(Money.of(l.delta))}`
      : l.unit === "percent"
        ? `${sign}${l.delta.replace(".", ",")} pt`
        : `${sign}${Number(l.delta).toLocaleString("fr-FR")}`;
  const good = zero ? null : l.lowerIsBetter ? neg : !neg;
  return { text, tone: good === null ? "text-muted" : good ? "text-success" : "text-danger" };
}

export default async function PrevisionsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("finance.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const today = todayParis();
  // « 2026-13-45 » : toISOString() d'une date impossible levait une erreur serveur (audit des bugs du 20/12).
  const start = isCalendarDay(str(sp.d)) ? str(sp.d) : today;
  const horizon = HORIZONS.find((h) => String(h) === str(sp.h)) ?? 14;
  const prevMonth = addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
  const month = isMonthKey(str(sp.m)) ? str(sp.m) : prevMonth;
  const refPeriod = monthOf(`${month}-01`);
  const raw: SimulationLevers = Object.fromEntries(LEVERS.map((l) => [l.key, str(sp[l.param]) || null]));

  const forecast = await calendarForecast(s.ctx, scope.establishmentIds, {
    from: start,
    to: addDays(start, horizon - 1),
  });
  const canEvents = hasPermission(s.ctx, "budget.manage");
  const estName = (id: string | null) =>
    id ? (scope.establishments.find((e) => e.id === id)?.name ?? "Établissement") : "Tous les établissements";
  const effectText = (f: string | null, n: number, min: string) =>
    f === null
      ? `pas encore mesurable (${pluriel(n, "exemple")}, ${min} minimum)`
      : `${Number(f) >= 1 ? "+" : ""}${Math.round((Number(f) - 1) * 100)} % (sur ${pluriel(n, "jour")})`;
  let leverError: string | null = null;
  let prof;
  try {
    prof = await profitability(s.ctx, scope.establishmentIds, refPeriod, raw, undefined, today);
  } catch (e) {
    if (!(e instanceof FinancialInputError)) throw e;
    leverError = e.message;
    prof = await profitability(s.ctx, scope.establishmentIds, refPeriod, {}, undefined, today);
  }
  const { breakEven: be, simulation: sim } = prof;
  // Sans une seule vente de référence ni réservation, 14 jours de « Donnée manquante » n'apprennent rien (C19-229).
  const noForecast = forecast.knownDays === 0 && forecast.reservedCovers === 0;
  const noBreakEven = allMissing([be.breakEvenRevenue, be.contributionMarginRate, be.fixedCharges, be.safetyMargin]);
  const noSimulation = allMissing(sim.lines.flatMap((l) => [l.base, l.simulated]));
  const keep = { e: scope.selection, d: start, h: String(horizon), m: month };

  return (
    <>
      <PageHeader
        eyebrow="ALTAIR Finance"
        title="Prévisions"
        description="Vos ventes attendues jour par jour, le montant à atteindre pour ne pas perdre d'argent, et un simulateur « et si ». Ce sont des prévisions, jamais un résultat réel ni comptable."
        actions={
          <form
            method="get"
            action="/finance/previsions"
            className="flex flex-wrap items-end gap-2"
            aria-label="Choisir l'établissement et la période de prévision"
          >
            <div>
              <label htmlFor="p-e" className="mb-1 block text-xs text-muted">
                Établissement
              </label>
              <Select id="p-e" name="e" defaultValue={scope.selection} className="h-9 min-w-48 text-meta">
                {scope.establishments.length > 1 && <option value="all">Tous les établissements</option>}
                {scope.establishments.map((e) => (
                  <option key={e.id} value={e.id}>
                    {e.name}
                  </option>
                ))}
              </Select>
            </div>
            <div>
              <label htmlFor="p-d" className="mb-1 block text-xs text-muted">
                À partir du
              </label>
              <Input id="p-d" name="d" type="date" defaultValue={start} className="h-9 text-meta" />
            </div>
            <div>
              <label htmlFor="p-h" className="mb-1 block text-xs text-muted">
                Horizon
              </label>
              <Select id="p-h" name="h" defaultValue={String(horizon)} className="h-9 text-meta">
                {HORIZONS.map((h) => (
                  <option key={h} value={h}>
                    {h} jours
                  </option>
                ))}
              </Select>
            </div>
            <input type="hidden" name="m" value={month} />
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

      <Card data-forecast>
        <CardTitle hint="ALTAIR regarde le même jour de semaine l'an dernier, autour de la même date. Il tient compte des couverts déjà réservés, des jours fériés, des vacances scolaires et de vos événements. La fourchette montre l'écart habituel autour de cette moyenne.">
          Chiffre d&apos;affaires prévu, du {fmtDay(forecast.period.from)} au {fmtDay(forecast.period.to)}
        </CardTitle>
        {!noForecast && (
          <div className="mb-4 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {forecast.total.value === null && forecast.knownTotal !== null ? (
              // Audit 100/100 C-09 : la période n'est pas entièrement prévisible ; on montre ce qui l'est,
              // en le disant, et on nomme les jours sans base, au lieu d'un « Donnée manquante » qui cache 12 jours sur 14.
              <article
                className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs"
                data-forecast-partial
              >
                <h3 className="text-xs font-medium text-muted">CA prévu sur la période (HT)</h3>
                <p className="num mt-2 text-h2 font-bold leading-none tracking-[-0.035em]">
                  {pluriel(forecast.knownDays, "jour")} sur {forecast.days.length} : {eur(forecast.knownTotal)}
                </p>
                <p className="mt-2 text-xs text-warning">
                  Sans base pour prévoir :{" "}
                  {forecast.days
                    .filter((d) => d.revenue.value === null)
                    .map((d) => `${d.weekday} ${fmtDay(d.date)}`)
                    .join(", ")}{" "}
                  (historique de l&apos;an dernier insuffisant). Le total de la période reste incomplet.
                </p>
              </article>
            ) : (
              <FigureCard figure={forecast.total} emphasis />
            )}
            <article
              className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs"
              data-forecast-range
            >
              <h3 className="text-xs font-medium text-muted">Fourchette sur la période</h3>
              <p className="num mt-2 text-xl font-bold tracking-[-0.02em]">
                {forecast.totalLow === null ? (
                  <span className="text-muted">Donnée manquante</span>
                ) : (
                  `${eur(forecast.totalLow)} – ${eur(forecast.totalHigh)}`
                )}
              </p>
              <p className="mt-2 text-xs text-muted">Somme des bornes de chaque jour : hypothèse prudente.</p>
            </article>
            <article className="rounded-[var(--radius-card)] border border-border bg-surface p-5 shadow-xs">
              <h3 className="text-xs font-medium text-muted">Couverts déjà réservés</h3>
              <p className="num mt-2 text-h2 font-bold leading-none tracking-[-0.035em]" data-forecast-reserved>
                {forecast.reservedCovers.toLocaleString("fr-FR")}
              </p>
              <p className="mt-2 text-xs text-muted">
                Réservations en attente ou confirmées ; annulations et non-venues exclues.
              </p>
            </article>
          </div>
        )}
        {forecast.knownDays === 0 && (
          <div className="mb-3">
            <Alert tone="info" title="Pas encore d'historique pour prévoir.">
              La prévision s&apos;appuie sur les ventes de l&apos;an dernier. Importez-les dans{" "}
              <Link className="text-accent hover:underline" href="/ventes">
                Ventes
              </Link>{" "}
              (au moins quelques semaines autour des mêmes dates).
            </Alert>
          </div>
        )}
        {!noForecast && (
          <>
            <ul className="mb-3 divide-y divide-border text-sm sm:hidden" data-forecast-phone>
              {forecast.days.map((d) => (
                <li key={d.date} className="flex items-baseline justify-between gap-3 py-2">
                  <span className="min-w-0">
                    <span className="capitalize">{d.weekday}</span> {fmtDay(d.date).slice(0, 5)}
                    {d.labels.length > 0 && <span className="block text-xs text-muted">{d.labels.join(" · ")}</span>}
                  </span>
                  <span className="shrink-0 text-right font-medium">
                    {d.closed ? <span className="text-muted">Fermé</span> : <FigureInline figure={d.revenue} />}
                  </span>
                </li>
              ))}
            </ul>
            <PhoneFold label="Fourchette, réservations et base de chaque jour">
              <div className="overflow-x-auto">
                <PhoneTable roomy className={tableClass}>
                  <thead>
                    <tr>
                      <th>Jour</th>
                      <th className="text-right">CA HT prévu</th>
                      <th className="text-right">Sans calendrier</th>
                      <th className="text-right">Fourchette</th>
                      <th className="text-right">Réservé</th>
                      <th>Calendrier</th>
                      <th>Base</th>
                      <th>Statut</th>
                    </tr>
                  </thead>
                  <tbody>
                    {forecast.days.map((d) => {
                      const sample = d.byEstablishment
                        .filter((x) => !x.closed)
                        .reduce((m, x) => Math.min(m, x.sampleSize), Number.POSITIVE_INFINITY);
                      return (
                        <tr key={d.date} data-forecast-day={d.date}>
                          <td className="whitespace-nowrap">
                            <span className="capitalize">{d.weekday}</span> {fmtDay(d.date)}
                          </td>
                          <td className="whitespace-nowrap text-right">
                            <FigureInline figure={d.revenue} />
                          </td>
                          <td className="num text-right text-muted" data-forecast-base>
                            {d.adjusted ? eur(d.base.value) : "="}
                          </td>
                          <td className="num whitespace-nowrap text-right text-muted">
                            {d.low === null ? "—" : `${eur(d.low)} – ${eur(d.high)}`}
                          </td>
                          <td className="num whitespace-nowrap text-right">
                            {d.reservedCovers ? `${d.reservedCovers} couv.` : "—"}
                          </td>
                          <td
                            className="max-w-64 text-xs"
                            data-forecast-labels
                            title={d.revenue.warnings.slice(0, -1).join(" · ")}
                          >
                            {d.labels.length ? d.labels.join(" · ") : <span className="text-muted">—</span>}
                          </td>
                          <td className="text-xs text-muted">
                            {d.closed
                              ? d.byEstablishment.every((x) => x.closedByHabit)
                                ? "Fermé d'habitude ce jour-là"
                                : "Fermé"
                              : d.revenue.value === null
                                ? "Aucune vente de référence"
                                : `${pluriel(Number.isFinite(sample) ? sample : 0, "jour")} N-1${d.drivenByReservations ? " · suit les réservations" : ""}`}
                          </td>
                          <td>
                            <StatusBadge status={d.revenue.status} />
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </PhoneTable>
              </div>
            </PhoneFold>
            <MotsDuTableau
              mots={{
                "Sans calendrier":
                  "La prévision avant de tenir compte des jours fériés, des vacances et de vos événements. « = » : rien ne change ce jour-là.",
                Fourchette: "Le résultat le plus bas et le plus haut auxquels vous attendre.",
                Réservé: "Les couverts déjà réservés pour ce jour.",
                Base: "Le nombre de jours de l'an dernier qui ont servi au calcul. Plus il y en a, plus la prévision est solide.",
              }}
            />
          </>
        )}
        <p className="mt-2 text-xs text-muted">
          {FORECAST_DISCLAIMER} Les non-venues ne sont pas déduites ; la météo n&apos;est pas encore prise en compte.
          {!noForecast && " Survolez la colonne « Calendrier » pour le détail de la correction."}
        </p>
      </Card>

      <Card className="mt-6" data-forecast-calendar>
        <CardTitle
          hint={`Jours fériés calculés ; vacances scolaires : ${SCHOOL_CALENDAR_SOURCE} (vérifié le ${fmtDay(SCHOOL_CALENDAR_CHECKED_ON)}). L'effet de chaque type de jour est mesuré sur vos ventes de l'année écoulée.`}
        >
          Calendrier et événements
        </CardTitle>
        <ul className="mb-4 space-y-1 text-sm" data-forecast-effects>
          {forecast.effects.map((e) => (
            <li key={e.establishmentId}>
              <strong>{estName(e.establishmentId)}</strong> · zone scolaire{" "}
              {e.zone ?? (
                <span className="text-warning">
                  inconnue (code postal à renseigner dans Réglages › Mes restaurants)
                </span>
              )}
              {" · "}jours fériés : {effectText(e.ferie.factor, e.ferie.samples, "2")}
              {" · "}vacances : {effectText(e.vacances.factor, e.vacances.samples, "5")}
            </li>
          ))}
        </ul>
        <h3 className="mb-2 text-sm font-medium">Événements de la période</h3>
        {!forecast.events.length ? (
          <p className="mb-3 text-sm text-muted">
            Aucun événement saisi sur ces dates (salon, concert, match, travaux, fermeture de rue…).
          </p>
        ) : (
          <ul className="mb-3 divide-y divide-border" data-forecast-events>
            {forecast.events.map((ev) => (
              <li key={ev.id} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <span>
                  <strong>{ev.label}</strong> · {fmtDay(ev.fromDay)}
                  {ev.toDay !== ev.fromDay ? ` → ${fmtDay(ev.toDay)}` : ""} · {estName(ev.establishmentId)} ·{" "}
                  {ev.impactPct === null ? (
                    <span className="text-muted">effet non chiffré</span>
                  ) : (
                    `${ev.impactPct.startsWith("-") ? "" : "+"}${Number(ev.impactPct).toLocaleString("fr-FR")} %`
                  )}
                  {ev.note ? <span className="text-muted"> · {ev.note}</span> : null}
                </span>
                {canEvents && (
                  <ActionForm
                    action={deleteForecastEventAction}
                    hidden={{ id: ev.id }}
                    submit="Retirer"
                    pending="…"
                    className="space-y-0"
                    buttonClass="h-8 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-danger hover:bg-surface-2 px-2.5 text-xs"
                    confirm="Retirer cet événement ? Les prévisions sont recalculées sans lui. Pour le remettre, il faudra le saisir à nouveau."
                  />
                )}
              </li>
            ))}
          </ul>
        )}
        {canEvents && (
          <details className="rounded-xl border border-border bg-surface-2/60 px-4 py-3">
            <summary className="cursor-pointer text-sm font-medium">Ajouter un événement</summary>
            <ActionForm
              action={addForecastEventAction}
              submit="Ajouter aux prévisions"
              reset
              className="mt-3 grid gap-3 sm:grid-cols-2 lg:grid-cols-3"
            >
              <div>
                <Label htmlFor="ev-label">Événement</Label>
                <Input id="ev-label" name="label" required placeholder="ex. Salon de l'agriculture" />
              </div>
              <div>
                <Label htmlFor="ev-est">Établissement</Label>
                <Select
                  id="ev-est"
                  name="establishmentId"
                  defaultValue={scope.establishmentIds.length === 1 ? scope.establishmentIds[0] : ""}
                >
                  {s.ctx.establishmentIds === null && <option value="">Tous les établissements</option>}
                  {scope.establishments.map((e) => (
                    <option key={e.id} value={e.id}>
                      {e.name}
                    </option>
                  ))}
                </Select>
              </div>
              <div>
                <Label htmlFor="ev-impact">Effet attendu sur le CA (%)</Label>
                <Input
                  id="ev-impact"
                  name="impactPct"
                  inputMode="decimal"
                  placeholder="ex. 30 ou -50 ; vide = non chiffré"
                />
              </div>
              <div>
                <Label htmlFor="ev-from">Du</Label>
                <Input id="ev-from" name="fromDay" type="date" required defaultValue={start} />
              </div>
              <div>
                <Label htmlFor="ev-to">Au (inclus)</Label>
                <Input id="ev-to" name="toDay" type="date" />
              </div>
              <div>
                <Label htmlFor="ev-note">Note</Label>
                <Input id="ev-note" name="note" placeholder="facultatif" />
              </div>
            </ActionForm>
          </details>
        )}
      </Card>

      <Card className="mt-6 max-sm:[&>header]:flex-col" data-break-even>
        <CardTitle
          hint="Calculé sur le résultat opérationnel estimé du mois choisi (ventes importées, achats, charges saisies et masse salariale estimée)."
          action={
            <form
              method="get"
              action="/finance/previsions"
              className="flex flex-wrap items-end gap-2"
              aria-label="Choisir le mois de référence"
            >
              {Object.entries({ e: keep.e, d: keep.d, h: keep.h }).map(([k, v]) => (
                <input key={k} type="hidden" name={k} value={v} />
              ))}
              <Input
                aria-label="Mois de référence"
                name="m"
                type="month"
                defaultValue={month}
                className="h-9 text-meta"
              />
              <button
                type="submit"
                className="h-10 rounded-btn border border-border bg-surface font-semibold shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-sm"
              >
                Changer
              </button>
            </form>
          }
        >
          Seuil de rentabilité — {monthLabel(month)}
          {prof.inProgress ? `, du 1er au ${fmtDay(prof.period.to)}` : ""}
        </CardTitle>
        {prof.salesLate.length > 0 && (
          <div className="mb-3" data-late-sales>
            <Alert tone="warning" title="Ventes pas toutes reçues : le seuil est peut-être déjà atteint">
              {lateSalesNotice(
                prof.salesLate,
                new Map(
                  scope.establishments.filter((e) => scope.establishmentIds.includes(e.id)).map((e) => [e.id, e.name]),
                ),
              )}{" "}
              Les charges de ces jours comptent déjà. La simulation part des mêmes ventes.
            </Alert>
          </div>
        )}
        {prof.purchasesGap && (
          <div className="mb-3" data-purchases-gap>
            <Alert tone="warning" title="Achats sans doute incomplets : le seuil paraît trop bas">
              Achats de marchandises à {prof.purchasesGap.currentPct.replace(".", ",")} % du CA, contre{" "}
              {prof.purchasesGap.usualPct.replace(".", ",")} % l&apos;an dernier sur la même période. Des factures
              d&apos;achat ne sont sans doute pas encore arrivées.
            </Alert>
          </div>
        )}
        {!noBreakEven && (
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
            <FigureCard figure={be.breakEvenRevenue} emphasis />
            <FigureCard figure={be.contributionMarginRate} />
            <FigureCard figure={be.fixedCharges} lowerIsBetter />
            <FigureCard figure={be.safetyMargin} />
          </div>
        )}
        <p className="mt-3 text-sm" data-break-even-date>
          {be.reached === null ? (
            <span className="text-muted">
              {noBreakEven
                ? "Aucune vente ni charge connue sur ce mois : le seuil s'affichera dès leur arrivée."
                : "Point mort : Donnée manquante (CA ou charges insuffisants pour le calculer)."}
            </span>
          ) : be.reached ? (
            <>
              Point mort atteint le <strong>{fmtDay(be.breakEvenDate!)}</strong> (jour {be.breakEvenDay}) au rythme
              moyen {prof.inProgress ? "des jours écoulés" : "du mois"} : au-delà, chaque euro de marge sur coûts
              variables devient du résultat.
            </>
          ) : (
            <span className={prof.salesLate.length ? "text-muted" : "text-danger"}>
              Seuil non atteint {prof.inProgress ? "à hier" : "sur ce mois"} : le CA HT (
              {formatFigure(prof.result.revenueHt)}) reste sous le seuil.
            </span>
          )}
        </p>
      </Card>

      <Card className="mt-6" data-simulator>
        <CardTitle
          hint={`Part du mois ${deMois(monthLabel(month))}${prof.inProgress ? " à ce jour" : ""} et applique vos hypothèses. Rien n'est enregistré.`}
        >
          Simulateur « et si »
        </CardTitle>
        {leverError && (
          <div className="mb-3">
            <Alert tone="warning" title={leverError}>
              Simulation affichée sans levier.
            </Alert>
          </div>
        )}
        {noSimulation ? (
          <p className="text-sm text-muted" data-no-simulation>
            Le simulateur part des ventes et des charges d&apos;un mois terminé. Il s&apos;ouvrira dès que ce mois en
            aura : choisissez un autre mois au-dessus ou importez vos ventes.
          </p>
        ) : (
          <>
            <form
              method="get"
              action="/finance/previsions"
              className="mb-4 grid grid-cols-2 gap-x-3 sm:grid-cols-3 lg:grid-cols-6"
              aria-label="Hypothèses de simulation"
            >
              {Object.entries(keep).map(([k, v]) => (
                <input key={k} type="hidden" name={k} value={v} />
              ))}
              {LEVERS.map((l) => (
                <div key={l.key} className="row-span-3 mb-3 grid grid-rows-subgrid gap-0 [&>label]:self-end">
                  <Label htmlFor={`sim-${l.param}`}>{l.label}</Label>
                  <Input
                    id={`sim-${l.param}`}
                    name={l.param}
                    inputMode="decimal"
                    defaultValue={str(sp[l.param])}
                    placeholder={l.placeholder}
                  />
                  <p className="mt-1 text-xs text-muted">{l.hint}</p>
                </div>
              ))}
              <div className="row-span-2 flex flex-wrap items-end gap-2">
                <button type="submit" className={buttonClass()}>
                  Simuler
                </button>
                <Link
                  href={`/finance/previsions?${new URLSearchParams(keep).toString()}`}
                  className="inline-flex h-10 items-center text-sm text-accent hover:underline"
                >
                  Effacer
                </Link>
              </div>
            </form>
            {/* Sans hypothèse, « simulé » répète l'estimé : replié au téléphone jusqu'à la première saisie. */}
            <PhoneFold label="Voir les chiffres de la simulation" open={Object.values(raw).some(Boolean)}>
              <div className="overflow-x-auto">
                <PhoneTable className={tableClass}>
                  <thead>
                    <tr>
                      <th>Indicateur</th>
                      <th className="text-right">{monthLabel(month)} (estimé)</th>
                      <th className="text-right">Simulé</th>
                      <th className="text-right">Écart</th>
                    </tr>
                  </thead>
                  <tbody>
                    {sim.lines.map((l) => {
                      const d = deltaText(l);
                      return (
                        <tr key={l.key} data-sim-line={l.key}>
                          <td>{l.label}</td>
                          <td className="text-right">
                            <FigureInline figure={l.base} />
                          </td>
                          <td className="text-right font-medium">
                            {l.simulated.value === null ? (
                              <span data-manque={pourquoiManque(l.simulated)} className="text-xs text-muted">
                                Donnée manquante
                              </span>
                            ) : (
                              <span
                                className="num"
                                title={[l.simulated.formula, ...l.simulated.warnings].join(" · ")}
                                data-figure={l.simulated.key}
                              >
                                {formatFigure(l.simulated)}
                              </span>
                            )}
                          </td>
                          <td className={`num text-right font-medium ${d.tone}`}>{d.text}</td>
                        </tr>
                      );
                    })}
                  </tbody>
                </PhoneTable>
              </div>
            </PhoneFold>
            <p className="mt-2 text-xs text-muted">
              Hypothèses : une hausse de prix ne change pas le coût matière ; une hausse de couverts l&apos;augmente en
              proportion ; un coût nourriture visé remplace ce calcul. Simulation de gestion, pas un résultat comptable.
            </p>
          </>
        )}
      </Card>
    </>
  );
}
