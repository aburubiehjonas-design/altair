import type { Metadata } from "next";
import Link from "next/link";
import { requirePage } from "@/lib/auth/session";
import { revenueForecast, profitability } from "@/lib/services/forecast";
import { FORECAST_DISCLAIMER, FinancialInputError, Money, addDays, formatEUR, type SimulationLevers, type SimulationLine } from "@/lib/finance";
import { monthOf } from "@/lib/reports/period";
import { Alert, buttonClass, Card, CardTitle, Input, Label, PageHeader, Select, tableClass } from "@/components/ui/primitives";
import { FigureCard, FigureInline, StatusBadge, formatFigure } from "@/components/finance/figure";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../scope-data";

export const metadata: Metadata = { title: "Prévisions" };

const HORIZONS = [7, 14, 31] as const;
const MONTHS = ["janvier", "février", "mars", "avril", "mai", "juin", "juillet", "août", "septembre", "octobre", "novembre", "décembre"];
const monthLabel = (m: string) => `${MONTHS[Number(m.slice(5, 7)) - 1]} ${m.slice(0, 4)}`;
const fmtDay = (d: string) => d.split("-").reverse().join("/");
const eur = (v: string | null) => (v === null ? "—" : formatEUR(Money.of(v)));
const str = (v: string | string[] | undefined) => (typeof v === "string" ? v : "");
const LEVERS: { key: keyof SimulationLevers; param: string; label: string; hint: string; placeholder: string }[] = [
  { key: "pricePct", param: "p", label: "Prix de vente (%)", hint: "ex. 5 pour +5 %", placeholder: "0" },
  { key: "coversPct", param: "c", label: "Couverts (%)", hint: "ex. -10", placeholder: "0" },
  { key: "foodCostPct", param: "f", label: "Food cost visé (%)", hint: "aliments + boissons ÷ CA HT", placeholder: "inchangé" },
  { key: "payrollPct", param: "s", label: "Masse salariale (%)", hint: "ex. 3", placeholder: "0" },
  { key: "fixedDeltaHt", param: "x", label: "Autres charges (€ HT sur le mois)", hint: "ex. -300 de loyer", placeholder: "0" },
];

function deltaText(l: SimulationLine): { text: string; tone: string } {
  if (l.delta === null) return { text: "—", tone: "text-muted" };
  const neg = l.delta.startsWith("-");
  const zero = /^-?0(\.0+)?$/.test(l.delta);
  const sign = neg ? "" : "+";
  const text = l.unit === "EUR" ? `${sign}${formatEUR(Money.of(l.delta))}` : l.unit === "percent" ? `${sign}${l.delta.replace(".", ",")} pt` : `${sign}${Number(l.delta).toLocaleString("fr-FR")}`;
  const good = zero ? null : l.lowerIsBetter ? neg : !neg;
  return { text, tone: good === null ? "text-muted" : good ? "text-success" : "text-danger" };
}

export default async function PrevisionsPage({ searchParams }: { searchParams: Promise<Record<string, string | string[] | undefined>> }) {
  const s = await requirePage("finance.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp);
  const today = todayParis();
  const validDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v) && new Date(`${v}T00:00:00Z`).toISOString().slice(0, 10) === v;
  const start = validDay(str(sp.d)) ? str(sp.d) : today;
  const horizon = HORIZONS.find((h) => String(h) === str(sp.h)) ?? 14;
  const prevMonth = addDays(`${today.slice(0, 7)}-01`, -1).slice(0, 7);
  const month = /^\d{4}-(0[1-9]|1[0-2])$/.test(str(sp.m)) ? str(sp.m) : prevMonth;
  const refPeriod = monthOf(`${month}-01`);
  const raw: SimulationLevers = Object.fromEntries(LEVERS.map((l) => [l.key, str(sp[l.param]) || null]));

  const forecast = await revenueForecast(s.ctx, scope.establishmentIds, { from: start, to: addDays(start, horizon - 1) });
  let leverError: string | null = null;
  let prof;
  try {
    prof = await profitability(s.ctx, scope.establishmentIds, refPeriod, raw);
  } catch (e) {
    if (!(e instanceof FinancialInputError)) throw e;
    leverError = e.message;
    prof = await profitability(s.ctx, scope.establishmentIds, refPeriod, {});
  }
  const { breakEven: be, simulation: sim } = prof;
  const keep = { e: scope.selection, d: start, h: String(horizon), m: month };

  return (
    <>
      <PageHeader eyebrow="ALTAIR Finance" title="Prévisions"
        description="Chiffre d'affaires attendu jour par jour, seuil de rentabilité et simulateur « et si ». Ce sont des prévisions de gestion : jamais un résultat réalisé ni comptable (Pennylane fait foi)."
        actions={
          <form method="get" action="/finance/previsions" className="flex flex-wrap items-end gap-2" aria-label="Choisir l'établissement et la période de prévision">
            <div><label htmlFor="p-e" className="mb-1 block text-[11px] text-muted">Établissement</label>
              <Select id="p-e" name="e" defaultValue={scope.selection} className="h-9 min-w-48 text-[13px]">
                {scope.establishments.length > 1 && <option value="all">Tous les établissements</option>}
                {scope.establishments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
              </Select></div>
            <div><label htmlFor="p-d" className="mb-1 block text-[11px] text-muted">À partir du</label><Input id="p-d" name="d" type="date" defaultValue={start} className="h-9 text-[13px]" /></div>
            <div><label htmlFor="p-h" className="mb-1 block text-[11px] text-muted">Horizon</label>
              <Select id="p-h" name="h" defaultValue={String(horizon)} className="h-9 text-[13px]">{HORIZONS.map((h) => <option key={h} value={h}>{h} jours</option>)}</Select></div>
            <input type="hidden" name="m" value={month} />
            <button type="submit" className="h-9 rounded-lg border border-border px-3 text-sm hover:border-accent">Afficher</button>
          </form>
        } />
      {scope.error && <div className="mb-4"><Alert tone="warning" title={scope.error} /></div>}

      <Card data-forecast>
        <CardTitle hint="Moyenne du même jour de semaine l'an dernier (la semaine correspondante et les 3 semaines avant et après), relevée par les couverts déjà réservés. Fourchette : moyenne ± écart type.">
          Chiffre d&apos;affaires prévu, du {fmtDay(forecast.period.from)} au {fmtDay(forecast.period.to)}
        </CardTitle>
        <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
          <FigureCard figure={forecast.total} emphasis />
          <article className="rounded-[var(--radius-card)] border border-border bg-surface p-4" data-forecast-range>
            <h3 className="text-xs font-medium text-muted">Fourchette sur la période</h3>
            <p className="num mt-2 text-lg font-semibold">{forecast.totalLow === null ? <span className="text-muted">Donnée manquante</span> : `${eur(forecast.totalLow)} – ${eur(forecast.totalHigh)}`}</p>
            <p className="mt-2 text-[11px] text-muted">Somme des bornes de chaque jour : hypothèse prudente.</p>
            {forecast.total.value === null && forecast.knownTotal !== null && <p className="mt-1 text-[11px] text-warning">Sur les {forecast.knownDays} jour(s) prévisibles seulement : {eur(forecast.knownTotal)}.</p>}
          </article>
          <article className="rounded-[var(--radius-card)] border border-border bg-surface p-4">
            <h3 className="text-xs font-medium text-muted">Couverts déjà réservés</h3>
            <p className="num mt-2 text-lg font-semibold" data-forecast-reserved>{forecast.reservedCovers.toLocaleString("fr-FR")}</p>
            <p className="mt-2 text-[11px] text-muted">Réservations en attente ou confirmées ; annulations et non-venues exclues. <Link className="text-accent hover:underline" href="/reservations">Réservations</Link></p>
          </article>
        </div>
        {forecast.knownDays === 0 && (
          <div className="mb-3"><Alert tone="info" title="Pas encore d'historique pour prévoir.">
            La prévision s&apos;appuie sur les ventes de l&apos;an dernier. Importez-les dans <Link className="text-accent hover:underline" href="/ventes">Ventes</Link> (au moins quelques semaines autour des mêmes dates).
          </Alert></div>
        )}
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead><tr><th>Jour</th><th className="text-right">CA HT prévu</th><th className="text-right">Fourchette</th><th className="text-right">Réservé</th><th>Base</th><th>Statut</th></tr></thead>
            <tbody>
              {forecast.days.map((d) => {
                const sample = d.byEstablishment.filter((x) => !x.closed).reduce((m, x) => Math.min(m, x.sampleSize), Number.POSITIVE_INFINITY);
                return (
                  <tr key={d.date} data-forecast-day={d.date}>
                    <td className="whitespace-nowrap"><span className="capitalize">{d.weekday}</span> {fmtDay(d.date)}</td>
                    <td className="text-right"><FigureInline figure={d.revenue} /></td>
                    <td className="num whitespace-nowrap text-right text-muted">{d.low === null ? "—" : `${eur(d.low)} – ${eur(d.high)}`}</td>
                    <td className="num text-right">{d.reservedCovers ? `${d.reservedCovers} couv.` : "—"}</td>
                    <td className="text-xs text-muted">{d.closed ? "Fermeture exceptionnelle" : d.revenue.value === null ? "Aucune vente de référence" : `${Number.isFinite(sample) ? sample : 0} jour(s) N-1${d.drivenByReservations ? " · suit les réservations" : ""}`}</td>
                    <td><StatusBadge status={d.revenue.status} /></td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[11px] text-muted">{FORECAST_DISCLAIMER} Les non-venues ne sont pas déduites ; la météo, les vacances et les événements ne sont pas encore pris en compte.</p>
      </Card>

      <Card className="mt-6" data-break-even>
        <CardTitle hint="Calculé sur le résultat opérationnel estimé du mois choisi (ventes importées, achats, charges saisies et masse salariale estimée)."
          action={
            <form method="get" action="/finance/previsions" className="flex items-end gap-2" aria-label="Choisir le mois de référence">
              {Object.entries({ e: keep.e, d: keep.d, h: keep.h }).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
              <Input aria-label="Mois de référence" name="m" type="month" defaultValue={month} className="h-9 text-[13px]" />
              <button type="submit" className="h-9 rounded-lg border border-border px-3 text-sm hover:border-accent">Changer</button>
            </form>
          }>
          Seuil de rentabilité — {monthLabel(month)}
        </CardTitle>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <FigureCard figure={be.breakEvenRevenue} emphasis />
          <FigureCard figure={be.contributionMarginRate} />
          <FigureCard figure={be.fixedCharges} lowerIsBetter />
          <FigureCard figure={be.safetyMargin} />
        </div>
        <p className="mt-3 text-sm" data-break-even-date>
          {be.reached === null ? <span className="text-muted">Point mort : Donnée manquante (CA ou charges insuffisants pour le calculer).</span>
            : be.reached ? <>Point mort atteint le <strong>{fmtDay(be.breakEvenDate!)}</strong> (jour {be.breakEvenDay}) au rythme moyen du mois : au-delà, chaque euro de marge sur coûts variables devient du résultat.</>
            : <span className="text-danger">Seuil non atteint ce mois-ci : le CA HT ({formatFigure(prof.result.revenueHt)}) reste sous le seuil.</span>}
        </p>
      </Card>

      <Card className="mt-6" data-simulator>
        <CardTitle hint={`Part du mois de ${monthLabel(month)} et applique vos hypothèses. Rien n'est enregistré.`}>Simulateur « et si »</CardTitle>
        {leverError && <div className="mb-3"><Alert tone="warning" title={leverError}>Simulation affichée sans levier.</Alert></div>}
        <form method="get" action="/finance/previsions" className="mb-4 grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6" aria-label="Hypothèses de simulation">
          {Object.entries(keep).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
          {LEVERS.map((l) => (
            <div key={l.key}>
              <Label htmlFor={`sim-${l.param}`}>{l.label}</Label>
              <Input id={`sim-${l.param}`} name={l.param} inputMode="decimal" defaultValue={str(sp[l.param])} placeholder={l.placeholder} />
              <p className="mt-1 text-[10px] text-muted">{l.hint}</p>
            </div>
          ))}
          <div className="flex items-end gap-2">
            <button type="submit" className={buttonClass()}>Simuler</button>
            <Link href={`/finance/previsions?${new URLSearchParams(keep).toString()}`} className="inline-flex h-10 items-center text-sm text-accent hover:underline">Effacer</Link>
          </div>
        </form>
        <div className="overflow-x-auto">
          <table className={tableClass}>
            <thead><tr><th>Indicateur</th><th className="text-right">{monthLabel(month)} (estimé)</th><th className="text-right">Simulé</th><th className="text-right">Écart</th></tr></thead>
            <tbody>
              {sim.lines.map((l) => {
                const d = deltaText(l);
                return (
                  <tr key={l.key} data-sim-line={l.key}>
                    <td>{l.label}</td>
                    <td className="text-right"><FigureInline figure={l.base} /></td>
                    <td className="text-right font-medium">{l.simulated.value === null ? <span className="text-xs text-muted">Donnée manquante</span> : <span className="num" title={[l.simulated.formula, ...l.simulated.warnings].join(" · ")} data-figure={l.simulated.key}>{formatFigure(l.simulated)}</span>}</td>
                    <td className={`num text-right font-medium ${d.tone}`}>{d.text}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
        <p className="mt-2 text-[11px] text-muted">Hypothèses : une hausse de prix ne change pas le coût matière ; une hausse de couverts l&apos;augmente en proportion ; un food cost visé remplace ce calcul. Simulation de gestion, pas un résultat comptable.</p>
      </Card>
    </>
  );
}
