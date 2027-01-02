import { withVisibleKinds } from "@/lib/team/absence-privacy";
import { type DB, db as defaultDb } from "@/lib/db/pool";
import { type AccessContext, canAccessEstablishment, canReadPayroll, assertPermission } from "@/lib/auth/permissions";
import { D } from "@/lib/finance";
import { mondayOf, weekDates, workedMinutes } from "@/lib/team/planning";
import { requireEstablishment } from "@/lib/services/core/scope";
import { employeeForOthers, contractForOthers } from "@/lib/services/team/team-commun";
import { isoDate } from "@/lib/services/team/planning-commun";
import {
  indisponibilites,
  lireSemaine,
  nomsDesRestaurants,
  salariesPretables,
  semainesAvant,
  servicesAilleurs,
} from "@/lib/services/team/planning-semaine-lectures";
import { horsPlanning } from "@/lib/team/hors-planning";
import { alertesSemaine } from "@/lib/services/team/planning-semaine-alertes";
import { ligneSalarie } from "@/lib/services/team/planning-semaine-salaries";

/** Semaine complète d'un établissement : salariés présents, shifts, absences, alertes HCR, compteurs et coût brut estimé. */
export async function getWeek(ctx: AccessContext, establishmentId: string, anyDate: string, dbx: DB = defaultDb) {
  return forViewer(ctx, await fullWeek(ctx, establishmentId, anyDate, dbx));
}

/**
 * Paie d'une personne (chantier 13, C13-008) : coût ÷ heures donnait le taux horaire de chacun à qui voit seulement
 * l'équipe. Sans lecture de la paie, ni taux, ni coût par salarié, ni montants du contrat ; les totaux restent. L'état civil
 * et les titres suivent les mêmes droits que la fiche de la personne (C13-026).
 */
export function forViewer<W extends Awaited<ReturnType<typeof fullWeek>>>(ctx: AccessContext, w: W) {
  const paySeen = canReadPayroll(ctx);
  const rows = w.rows.map((r) => ({
    ...r,
    employee: employeeForOthers(ctx, r.employee),
    contract: contractForOthers(ctx, r.contract),
    contractByDay: Object.fromEntries(
      Object.entries(r.contractByDay).map(([d, c]) => [d, contractForOthers(ctx, c)]),
    ) as typeof r.contractByDay,
  }));
  if (paySeen) return { ...w, rows, paySeen };
  return {
    ...w,
    paySeen,
    rows: rows.map((r) => ({
      ...r,
      rate: null,
      cost: null,
    })),
  };
}

export async function fullWeek(ctx: AccessContext, establishmentId: string, anyDate: string, dbx: DB) {
  assertPermission(ctx, "team.view");
  await requireEstablishment(ctx, establishmentId, dbx);
  const monday = mondayOf(isoDate.parse(anyDate)),
    days = weekDates(monday);
  const lu = await lireSemaine(ctx, establishmentId, monday, dbx);
  const { shiftRows, edgeShifts, week, idleShifts, noteRows, emps } = lu;
  const absences = withVisibleKinds(ctx, lu.allAbsences);
  // Présents : sous contrat au moins un jour de la semaine, ou déjà planifiés.
  const all = emps.map((e) => ligneSalarie(e, days, lu, absences));
  // Masqués du planning (ou sortis) : affichés seulement s'ils ont un shift ou une absence cette semaine.
  const hidden = all
    .filter(
      (r) =>
        !r.shifts.length && !r.absences.length && !r.employee.archivedAt && r.contract && r.employee.planningHidden,
    )
    .map((r) => ({ id: r.employee.id, name: `${r.employee.firstName} ${r.employee.lastName}`, team: r.employee.team }));
  const shown = all.filter(
    (r) => r.shifts.length || r.absences.length || (!r.employee.archivedAt && r.contract && !r.employee.planningHidden),
  );
  const rowIds = shown.map((r) => r.employee.id);
  const previousWeeks = await semainesAvant(ctx, monday, rowIds, dbx);
  const elsewhere = await servicesAilleurs(ctx, establishmentId, monday, rowIds, dbx);
  // Même contrat dans tous les restaurants : l'écart compte aussi les heures prévues ailleurs, comme le cumul et les alertes.
  // Un salarié prêté 4 h affichait « −35 h » ici, et son restaurant ne voyait pas ces 4 h (C02-296).
  const away = new Map<string, { minutes: number; hidden: boolean }>();
  for (const s of elsewhere) {
    if (!s.employeeId || idleShifts.has(s.id)) continue;
    const g = away.get(s.employeeId) ?? { minutes: 0, hidden: false };
    // Restaurant hors du périmètre du compte : compté dans l'écart, jamais détaillé, comme à la préparation de paie.
    away.set(s.employeeId, {
      minutes: g.minutes + workedMinutes(s),
      hidden: g.hidden || !canAccessEstablishment(ctx, s.establishmentId),
    });
  }
  const rows = shown.map((r) => {
    const g = away.get(r.employee.id);
    return {
      ...r,
      /** Heures prévues ailleurs ; null : il y en a, dans un restaurant que ce compte ne voit pas. */
      elsewhereMinutes: g?.hidden ? null : (g?.minutes ?? 0),
      diffMinutes: r.diffMinutes === null ? null : r.diffMinutes + (g?.minutes ?? 0),
    };
  });
  const weekShifts = [...edgeShifts, ...shiftRows, ...elsewhere];
  const places = await nomsDesRestaurants(ctx, weekShifts, dbx);
  const availabilityRows = await indisponibilites(ctx, rowIds, dbx);
  const alerts = alertesSemaine(rows, {
    monday,
    week,
    weekShifts,
    absences,
    idleShifts,
    previousWeeks,
    availabilityRows,
    places,
  });
  const unassigned = shiftRows.filter((s) => !s.employeeId);
  const rowSet = new Set(rows.map((r) => r.employee.id));
  const loanable = await salariesPretables(ctx, establishmentId, rowSet, dbx);
  const plannedMinutes = rows.reduce((n, r) => n + r.minutes, 0);
  const costKnown = rows.filter((r) => r.minutes > 0).every((r) => r.cost !== null);
  const cost = rows.reduce((t, r) => (r.cost ? t.plus(r.cost) : t), new D(0));
  const teams = [...new Set([...rows.map((r) => r.employee.team), ...unassigned.map((s) => s.team)])];
  return {
    monday,
    days,
    rows,
    hidden,
    /** Pourquoi quelqu'un n'est pas dans cette semaine : pas de contrat, ou un contrat qui commence plus tard. */
    hors: horsPlanning(
      emps.filter((e) => e.establishmentId === establishmentId && !rowSet.has(e.id)),
      lu.contracts,
      days[6]!,
    ),
    loanable,
    unassigned,
    teams,
    alerts,
    plannedMinutes,
    cost: costKnown ? cost : null,
    costPartial: !costKnown ? cost : null,
    status: week?.publishedAt
      ? week.changedAt
        ? "modifie"
        : "publie"
      : ("brouillon" as "brouillon" | "publie" | "modifie"),
    publishedAt: week?.publishedAt ?? null,
    shiftCount: shiftRows.length,
    /** Services laissés au planning d'un salarié absent toute la journée : affichés, jamais comptés. */
    idleShifts,
    /** null = toutes les équipes (ou rien de publié) ; sinon les équipes publiées. */
    publishedTeams: week?.publishedAt ? (week.publishedTeams ?? null) : null,
    hasPublishedPdf: !!week?.publishedAt && week.hasPdf,
    notes: Object.fromEntries(noteRows.map((n) => [n.date, n.text])) as Record<string, string>,
    budget: {
      salesForecastHt: week?.salesForecastHt ? new D(week.salesForecastHt) : null,
      hoursBudget: week?.hoursBudget ? new D(week.hoursBudget) : null,
    },
  };
}
