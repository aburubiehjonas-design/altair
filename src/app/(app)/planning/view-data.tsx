import { estTelephone } from "@/lib/web/telephone";
import { requirePage } from "@/lib/auth/session";
import { canReadPayroll, hasPermission } from "@/lib/auth/permissions";
import { weekSignatures } from "@/lib/services/team/planning-signatures";
import { hourBankEnabled } from "@/lib/services/team/hour-bank";
import { clockedTimesForWeek, listShiftTemplates } from "@/lib/services/team/planning-rapide";
import { cumulativeBalances } from "@/lib/services/team/planning-cumuls";
import { planningFavoriteAbsences, prefillWeeklyRest } from "@/lib/services/team/planning";
import { weekPerformance } from "@/lib/services/team/planning-validation";
import { leaveBalancesFor } from "@/lib/services/team/leave";
import { planningCostStrip, planningMonthTotals, planningRealStrip } from "@/lib/services/team/planning-strip";
import { DayWeatherBadge } from "@/components/planning/day-weather";
import { weatherForEstablishment } from "@/lib/services/steering/weather";
import { DayGroupsBadge } from "@/components/planning/day-groups";
import { groupCoversForPlanning } from "@/lib/services/marketing/group-bookings";
import { addDays, mondayOf, shiftColor, workedMinutes } from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { departmentOf, schoolZoneOf } from "@/lib/forecast/calendar";
import {
  ensureSchoolCalendar,
  nearbyEventsFor,
  parisHotelOccupancy,
  type DayEvents,
} from "@/lib/services/steering/public-data";
import { DayEventsBadge } from "@/components/planning/day-events";
import { Badge } from "@/components/ui/primitives";
import { loadScope } from "../scope-data";
import { isDate, fmtDay } from "./format";

import { planningPanel } from "./panel";
import { shiftHelpers } from "./shift-cards";
/**
 * Données et petits rendus du planning, calculés une fois pour la page et ses sections (audit d'architecture ARC-03,
 * v0.621 : la page faisait 1 800 lignes). Code déplacé tel quel depuis page.tsx.
 */
export async function loadPlanningView(
  s: Awaited<ReturnType<typeof requirePage>>,
  sp: Record<string, string | string[] | undefined>,
) {
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const zone = est ? schoolZoneOf(est.postalCode) : null;
  const department = est ? departmentOf(est.postalCode) : null;
  if (!est) return null;
  // v0.764 : vacances publiées par l'API officielle au-delà de la table intégrée (lecture en base au plus une fois par heure).
  await ensureSchoolCalendar();
  const today = todayParis();
  const monday = mondayOf(isDate(sp.semaine) ? sp.semaine : isDate(sp.jour) ? sp.jour : today);
  // RH-005 (audit 13/12/2026) : sur téléphone, /planning ouvre la vue Jour en cartes légères (pas la grille de 7 jours).
  const phone = await estTelephone();
  const vue: "jour" | "semaine" | "heures" =
    sp.vue === "jour" || (phone && !sp.vue && !isDate(sp.semaine))
      ? "jour"
      : sp.vue === "heures"
        ? "heures"
        : "semaine";
  const jour =
    isDate(sp.jour) && mondayOf(sp.jour) === monday
      ? sp.jour
      : monday <= today && today <= addDays(monday, 6)
        ? today
        : monday;
  // v0.318 : jours « indisponible » de la fiche salarié → repos hebdomadaire posé d'avance (une seule fois, ensuite libre).
  await prefillWeeklyRest(s.ctx, est.id, monday, { today });
  // v0.572 : toutes les lectures de la semaine partent ensemble (avant : 4 vagues l'une après l'autre).
  const perfP = weekPerformance(s.ctx, est.id, monday);
  const clockedP = clockedTimesForWeek(s.ctx, est.id, monday);
  const [
    perf,
    templates,
    clocked,
    balances,
    strip,
    favoriteAbsences,
    hourBank,
    sigs,
    realStrip,
    weather,
    groups,
    leave,
    events,
    hotels,
  ] = await Promise.all([
    perfP,
    listShiftTemplates(s.ctx, est.id),
    clockedP,
    cumulativeBalances(s.ctx, est.id, monday),
    planningCostStrip(s.ctx, est.id, monday),
    planningFavoriteAbsences(s.ctx, est.id),
    hourBankEnabled(s.ctx, est.id),
    weekSignatures(s.ctx, est.id, monday),
    clockedP.then((c) => planningRealStrip(s.ctx, est.id, monday, { today, clocked: c })),
    weatherForEstablishment(s.ctx, est.id, monday, addDays(monday, 6)),
    /** Couverts de groupe (Club des restaurants) sous chaque jour : demandé explicitement par le porteur le 15/12/2026. */
    groupCoversForPlanning(s.ctx, est.id, monday, addDays(monday, 6)),
    perfP.then((p) =>
      leaveBalancesFor(
        s.ctx,
        p.week.rows.map((r) => r.employee.id),
      ),
    ),
    // v0.764 : événements ponctuels à moins de 1 km (Paris) et occupation des hôtels de Paris (INSEE). Repères
    // d'appoint : une lecture en échec ne bloque jamais le planning (rien affiché).
    nearbyEventsFor(s.ctx, est.id, monday, addDays(monday, 6)).catch(() => ({
      covered: false,
      byDay: new Map<string, DayEvents>(),
    })),
    parisHotelOccupancy().catch(() => null),
  ]);
  const Groups = ({ date, className }: { date: string; className?: string }) => (
    <DayGroupsBadge
      covers={groups.byDay.get(date)}
      detail={groups.detail.get(date)}
      date={date}
      className={className}
    />
  );
  /** Météo du jour (v0.446) : observée pour les jours passés, prévue pour les jours à venir ; rien si inconnue. */
  const Weather = ({ date, className }: { date: string; className?: string }) => (
    <DayWeatherBadge w={weather.days.get(date)} station={weather.station} date={date} className={className} />
  );
  const Events = ({ date, className }: { date: string; className?: string }) => (
    <DayEventsBadge ev={events.byDay.get(date)} date={date} className={className} />
  );
  // v0.375 : objectifs suivis au mois → totaux du mois civil (prévu et réel) dans la colonne de gauche du panneau.
  const monthTotals =
    strip.objectivePeriod === "mois"
      ? await Promise.all([
          planningMonthTotals(s.ctx, est.id, monday, { mode: "budget", today }),
          planningMonthTotals(s.ctx, est.id, monday, {
            mode: "reel",
            today,
            clockedFor: (m) => clockedTimesForWeek(s.ctx, est.id, m),
          }),
        ])
      : null;
  const monthLabel = monthTotals
    ? new Date(`${monthTotals[0].month}-15T12:00:00Z`).toLocaleDateString("fr-FR", { month: "long", timeZone: "UTC" })
    : "";
  // v0.272 : envoyés à signer mais pas (ou plus) signés → alerte au responsable avec « Relancer ».
  const unsigned = [...sigs.entries()]
    .filter(([, v]) => v.status === "envoye" || v.status === "a_resigner")
    .map(([id]) => id);
  const w = perf.week;
  const canManage = hasPermission(s.ctx, "team.manage");
  // Audit UX v0.625 (A2) : « Fin de mois » seulement pour qui peut lire la paie (le chef tombait sur « Accès refusé »).
  const canPayroll = canReadPayroll(s.ctx);
  // Filtre d'équipe (salle, cuisine…) : même vue, une équipe ou toutes.
  const teamFilter = typeof sp.equipe === "string" && w.teams.includes(sp.equipe) ? sp.equipe : null;
  const shownTeams = teamFilter ? [teamFilter] : w.teams;
  const eq = teamFilter ? `&equipe=${encodeURIComponent(teamFilter)}` : "";
  const base = `/planning?e=${est.id}${eq}`;
  const weekHref = (m: string) =>
    `${base}&semaine=${m}${vue === "jour" ? `&vue=jour&jour=${addDays(m, (Date.parse(jour) - Date.parse(monday)) / 86_400_000)}` : vue === "heures" ? "&vue=heures" : ""}`;
  // Vue Mois : elle n'emprunte que la fenêtre d'édition ; fermer ou enregistrer ramène au mois.
  const month = sp.vue === "mois";
  // Unité des congés (réglage de l'établissement) et département : fériés compris dans un congé posé (C02-011).
  const leaveRule = { unit: [...leave.values()][0]?.cp.unit ?? ("ouvrables" as const), department };
  const c = { leaveRule, establishmentId: est.id, vue: month ? ("mois" as const) : vue };
  const employees = [
    ...w.rows
      .filter((r) => !r.employee.archivedAt)
      .map((r) => ({
        id: r.employee.id,
        name: `${r.employee.firstName} ${r.employee.lastName}`,
        team: r.employee.team,
      })),
    // Audit RH v0.631 : salariés d'un autre restaurant de la même société, prêtables (en fin de liste).
    ...w.loanable.map((x) => ({
      id: x.id,
      name: `${x.firstName} ${x.lastName} (prêt · ${x.establishmentName})`,
      team: x.team,
    })),
  ];
  const allShifts = [...w.rows.flatMap((r) => r.shifts), ...w.unassigned];

  // Fenêtre d'édition complète (« Plus d'options ») : couleur, note, validation des heures réelles, absence sur plusieurs jours.
  const editShift = typeof sp.shift === "string" ? allShifts.find((x) => x.id === sp.shift) : undefined;
  const addFor = typeof sp.ajout === "string" ? sp.ajout : null;
  const absFor = typeof sp.absence === "string" ? w.rows.find((r) => r.employee.id === sp.absence) : undefined;
  const editDate = isDate(sp.date) ? sp.date : jour;
  const closeHref = month
    ? `${base}&vue=mois&mois=${editDate.slice(0, 7)}`
    : vue === "jour"
      ? `${base}&semaine=${monday}&vue=jour&jour=${jour}`
      : vue === "heures"
        ? `${base}&semaine=${monday}&vue=heures`
        : `${base}&semaine=${monday}`;
  const bulk = canManage && sp.panneau === "suppression";
  const panel = planningPanel({
    bulk,
    canManage,
    closeHref,
    c,
    w,
    shownTeams,
    editShift,
    addFor,
    absFor,
    editDate,
    employees,
    templates,
    today,
  });

  const teamPublished = (t: string) => w.status !== "brouillon" && (!w.publishedTeams || w.publishedTeams.includes(t));
  const statusBadge =
    w.status !== "brouillon" && w.publishedTeams ? (
      <Badge tone="warning">Publié pour {w.publishedTeams.join(", ")}</Badge>
    ) : w.status === "publie" ? (
      <Badge tone="success">Publié le {w.publishedAt!.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}</Badge>
    ) : w.status === "modifie" ? (
      <Badge tone="warning">Modifié depuis la publication</Badge>
    ) : (
      <Badge>Brouillon</Badge>
    );
  const dayMinutes = (d: string) =>
    allShifts
      .filter((x) => x.date === d && x.employeeId && !w.idleShifts.has(x.id))
      .reduce((n, x) => n + workedMinutes(x), 0);
  const alertsBy = (empId: string) => w.alerts.filter((a) => a.employeeId === empId);

  const { workedWeek, card, clockedLine } = shiftHelpers({ allShifts, clocked, w });

  const weekLabel = `${fmtDay(monday)} - ${fmtDay(addDays(monday, 6), true)}`;
  const tplView = templates.map((t) => ({
    id: t.id,
    name: t.name,
    startTime: t.startTime,
    endTime: t.endTime,
    resumeStart: t.resumeStart,
    resumeEnd: t.resumeEnd,
    breakMinutes: t.breakMinutes,
    team: t.team,
    cls: shiftColor({ color: t.color, team: t.team ?? "" }).cls,
    meals: t.meals,
    tag: t.tag,
    color: t.color,
  }));

  return {
    s,
    sp,
    scope,
    est,
    zone,
    department,
    Events,
    hotels: department === "75" ? hotels : null,
    today,
    monday,
    phone,
    vue,
    jour,
    Groups,
    Weather,
    monthTotals,
    monthLabel,
    unsigned,
    w,
    canManage,
    canPayroll,
    teamFilter,
    shownTeams,
    eq,
    base,
    weekHref,
    c,
    leaveRule,
    employees,
    allShifts,
    editShift,
    addFor,
    absFor,
    editDate,
    closeHref,
    bulk,
    panel,
    teamPublished,
    statusBadge,
    dayMinutes,
    alertsBy,
    workedWeek,
    card,
    clockedLine,
    weekLabel,
    tplView,
    perf,
    templates,
    clocked,
    balances,
    strip,
    favoriteAbsences,
    hourBank,
    sigs,
    realStrip,
    weather,
    groups,
    leave,
  };
}

export type PlanningView = NonNullable<Awaited<ReturnType<typeof loadPlanningView>>>;
export type Shift = PlanningView["allShifts"][number];
