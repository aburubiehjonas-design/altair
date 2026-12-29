import { requirePage } from "@/lib/auth/session";
import { profitability } from "@/lib/services/finance/forecast";
import { calendarForecast } from "@/lib/services/finance/forecast-calendar";
import { hasPermission } from "@/lib/auth/permissions";
import { FinancialInputError, addDays, type SimulationLevers, allMissing } from "@/lib/finance";
import { monthOf } from "@/lib/reports/period";
import { todayParis } from "@/lib/web/scope";
import { loadScope } from "../../scope-data";
import { pluriel } from "@/lib/format/pluriel";
import { isCalendarDay } from "@/lib/format/date-heure";
import { isMonthKey } from "@/lib/web/params";
import { HORIZONS, str, LEVERS } from "./previsions-commun";

/** Page Prévisions : tout ce qu'elle affiche, lu une seule fois. */
export async function previsionsPageData(
  s: Awaited<ReturnType<typeof requirePage>>,
  searchParams: Promise<Record<string, string | string[] | undefined>>,
) {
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

  const forecast = await calendarForecast(
    s.ctx,
    scope.establishmentIds,
    {
      from: start,
      to: addDays(start, horizon - 1),
    },
    undefined,
    today,
  );
  const canEvents = hasPermission(s.ctx, "budget.manage");
  const estName = (id: string | null) =>
    id ? (scope.establishments.find((e) => e.id === id)?.name ?? "Établissement") : "Tous les établissements";
  const effectText = (f: string | null, n: number, min: string) =>
    f === null
      ? `pas encore mesurable (${pluriel(n, "exemple")}, ${min} minimum)`
      : `${Number(f) >= 1 ? "+" : "−"}${Math.abs(Math.round((Number(f) - 1) * 100))} % (sur ${pluriel(n, "jour")})`;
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
  // Sans année passée, un seul restaurant bloque le total de tous : il est nommé (C19-478), comme dans IA.LTAIR.
  const blocking = forecast.effects
    .map((e) => e.establishmentId)
    .filter((id) => {
      const open = forecast.days.flatMap((j) => j.byEstablishment.filter((x) => x.establishmentId === id && !x.closed));
      return open.length > 0 && open.every((x) => x.central === null);
    });
  const blockedBy = blocking.length < forecast.effects.length ? blocking.map(estName) : [];
  const noBreakEven = allMissing([be.breakEvenRevenue, be.contributionMarginRate, be.fixedCharges, be.safetyMargin]);
  const noSimulation = allMissing(sim.lines.flatMap((l) => [l.base, l.simulated]));
  const keep = { e: scope.selection, d: start, h: String(horizon), m: month };
  return {
    be,
    blockedBy,
    canEvents,
    effectText,
    estName,
    forecast,
    horizon,
    keep,
    leverError,
    month,
    noBreakEven,
    noForecast,
    noSimulation,
    prof,
    raw,
    scope,
    sim,
    sp,
    start,
  } as const;
}
export type PrevisionsPageData = Awaited<ReturnType<typeof previsionsPageData>>;
