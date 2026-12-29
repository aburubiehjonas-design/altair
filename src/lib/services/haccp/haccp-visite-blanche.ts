/**
 * Visite blanche HACCP (v0.384) : rassemble ce que l'établissement a déjà enregistré (30 derniers jours, aujourd'hui exclu)
 * et le passe à la grille de `src/lib/haccp/visite-blanche.ts`. Lecture seule : rien n'est enregistré, rien n'est envoyé.
 */
import { db as defaultDb, type DB } from "@/lib/db/pool";
import { assertPermission, type AccessContext } from "@/lib/auth/permissions";
import { RESULTAT_LABO_JOURS } from "@/lib/haccp/contrat-passages";
import { serviceDay } from "@/lib/haccp/service-time";
import { visiteBlanche, type Completion, type VisiteInput, type VisiteResult } from "@/lib/haccp/visite-blanche";
import { haccpDashboard } from "@/lib/services/haccp/haccp";
import { haccpDailyGrid, type DailyGrid, type DailyModule } from "@/lib/services/haccp/haccp-daily";
import { fryerChecks } from "@/lib/services/haccp/haccp-huiles";
import { routineStats } from "@/lib/services/haccp/haccp-routines";
import { traceStats } from "@/lib/services/haccp/haccp-trace-lecture";
import { openedProductsWatch } from "@/lib/services/haccp/haccp-opened";
import { openCorrectiveCount } from "@/lib/services/haccp/haccp-corrective";
import { pestOverview } from "@/lib/services/haccp/pest-control";
import { labOverview } from "@/lib/services/haccp/lab-sampling";
import { haccpPms } from "@/lib/services/haccp/haccp-pms";
import { personnelBoard } from "@/lib/services/haccp/haccp-personnel";
import { runningPastDue } from "@/lib/services/haccp/haccp-attente";
import { thermometersDue } from "@/lib/services/haccp/haccp-thermometers";
import { haccpAllergens } from "@/lib/services/haccp/allergen-matrix";
import { dishesToComplete } from "@/lib/haccp/allergens";
import { todayParis } from "@/lib/web/scope";
import { requireEstablishment } from "@/lib/services/core/scope";
import { closuresOf } from "@/lib/services/haccp/haccp-routines-commun";

export const VISITE_WINDOW_DAYS = 30;

const addDays = (day: string, n: number) =>
  new Date(Date.parse(`${day}T12:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);
/** Analyses non conformes de l'année qu'aucune analyse conforme n'a suivies (liste du plus récent au plus ancien). */
export function openLabNonConform(
  visits: readonly { visitOn: string; result: string | null; cancelledAt: Date | null }[],
  since: string,
): number {
  let n = 0;
  for (const v of visits) {
    if (v.cancelledAt || v.visitOn < since) continue;
    if (v.result === "conforme") break;
    if (v.result === "non_conforme") n++;
  }
  return n;
}
/** Jours depuis un enregistrement ; `closed` : jours de fermeture exceptionnelle à ne pas compter (C01-355). */
const ageDays = (last: Date | null, now: Date, closed = 0) =>
  last ? Math.max(0, Math.floor((now.getTime() - last.getTime()) / 86_400_000) - closed) : null;

/** Fait sur attendu d'un module, jours ouverts seulement ; null si aucun jour n'avait d'objectif. */
export function completionOf(grid: DailyGrid, module: DailyModule): Completion | null {
  const row = grid.rows.find((r) => r.module === module);
  if (!row) return null;
  const c: Completion = { done: 0, expected: 0, expectedDays: 0, missedDays: 0 };
  let any = false;
  grid.days.forEach((d, i) => {
    const cell = row.cells[i];
    if (!d.open || !cell || !cell.expected) return;
    any = true;
    c.expectedDays += 1;
    c.expected += cell.expected;
    c.done += Math.min(cell.done, cell.expected);
    if (cell.done < cell.expected) c.missedDays += 1;
  });
  return any ? c : null;
}

export type VisiteBlancheReport = VisiteResult & { from: string; to: string; computedAt: Date };

export async function haccpVisiteBlanche(
  ctx: AccessContext,
  establishmentId: string,
  now: Date = new Date(),
  dbx: DB = defaultDb,
): Promise<VisiteBlancheReport> {
  assertPermission(ctx, "haccp.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const yesterday = addDays(serviceDay(now), -1);
  const [
    grid,
    [board],
    routines,
    traces,
    opened,
    corrective,
    pest,
    lab,
    fryers,
    pms,
    staff,
    running,
    thermometers,
    allergens,
    closedBetween,
  ] = await Promise.all([
    haccpDailyGrid(ctx, establishmentId, { days: VISITE_WINDOW_DAYS, endDay: yesterday, now }, dbx),
    haccpDashboard(ctx, [establishmentId], now, dbx),
    routineStats(ctx, establishmentId, now, dbx),
    traceStats(ctx, establishmentId, now, dbx),
    openedProductsWatch(ctx, establishmentId, now, dbx),
    openCorrectiveCount(ctx, establishmentId, dbx),
    pestOverview(ctx, establishmentId, now, dbx),
    labOverview(ctx, establishmentId, now, dbx),
    fryerChecks(ctx, establishmentId, dbx),
    haccpPms(ctx, establishmentId, now, dbx),
    personnelBoard(ctx, establishmentId, todayParis(now), dbx),
    runningPastDue(ctx, [establishmentId], now, dbx),
    thermometersDue(ctx, establishmentId, now, dbx),
    haccpAllergens(ctx, establishmentId, dbx),
    closuresOf(dbx, establishmentId),
  ]);
  const zero: Completion = { done: 0, expected: 0, expectedDays: 0, missedDays: 0 };
  // C01-114 : la friteuse la moins suivie, pas la dernière contrôlée, qui cachait les autres.
  const fryer = [...fryers].sort((a, b) => (a.last?.getTime() ?? 0) - (b.last?.getTime() ?? 0))[0];
  const closedSince = (last: Date | null) => (last ? closedBetween(serviceDay(last), serviceDay(now)) : 0);
  const age = (last: Date | null) => ageDays(last, now, closedSince(last));
  const lastReception = board?.receptions.last ?? null;
  const lastPest = pest.visits.find((v) => !v.cancelledAt) ?? null;
  const input: VisiteInput = {
    equipment: board?.today.equipment ?? 0,
    temperatures: completionOf(grid, "temperatures") ?? zero,
    thermometers,
    receptionsExpected: completionOf(grid, "receptions"),
    closureDeducted: [lastReception, fryer?.last ?? null, traces.traces.last].some((d) => closedSince(d) > 0),
    receptionsTotal: board?.receptions.total ?? 0,
    receptionLastDays: age(lastReception),
    cleaningTasks: routines.cleaning.tasks,
    cleaning: completionOf(grid, "nettoyage") ?? zero,
    cleaningPeriodic: routines.cleaning.periodic,
    checklistTemplates: routines.checklists.templates,
    checklists: completionOf(grid, "checklists") ?? zero,
    fryers: fryers.length,
    oilLastDays: age(fryer?.last ?? null),
    oilFryer: fryers.length > 1 ? fryer!.name : null,
    traceLastDays: age(traces.traces.last),
    openedExpired: opened.filter((o) => o.status === "depassee").length,
    coolingLate: traces.cooling.late,
    coolingToEnd: traces.cooling.endDue,
    productTempsLate: running.filter((r) => r.state === "produit").length,
    correctiveOpen: corrective.open,
    correctiveOldestDays: ageDays(corrective.oldest, now),
    pest: {
      contract: !!pest.contract,
      contractExpired: pest.contractExpired,
      late: pest.late,
      visited: !!lastPest,
      scheduled: !!pest.nextDue,
      lastActivity: lastPest?.activity ?? null,
    },
    lab: {
      contract: !!lab.contract,
      contractExpired: lab.contractExpired,
      late: lab.late,
      nonConform12m: openLabNonConform(lab.visits, addDays(serviceDay(now), -365)),
      visits12m: lab.last12,
      overdueResults: lab.visits.filter(
        (v) => !v.cancelledAt && v.result === "en_attente" && addDays(v.visitOn, RESULTAT_LABO_JOURS) < serviceDay(now),
      ).length,
    },
    pms: {
      validated: !!pms.validation,
      upToDate: !!pms.validation?.upToDate,
      reviewOverdue: pms.review.overdue,
    },
    training: { staff: staff.status.staff, trained: staff.status.trained, proven: staff.status.proven },
    allergens: { dishes: allergens.dishes.length, incomplete: dishesToComplete(allergens.dishes).length },
  };
  return { ...visiteBlanche(input, `?e=${establishmentId}`), from: grid.days[0]!.day, to: yesterday, computedAt: now };
}
