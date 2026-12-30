import { shiftsAilleurs } from "@/lib/services/team/planning-ailleurs";
import { weekAnnounced } from "@/lib/services/team/planning-collegue";
import { shiftsOfAbsentees } from "@/lib/services/team/planning-shifts-absents";
import { estTelephone } from "@/lib/web/telephone";
import { requirePage } from "@/lib/auth/session";
import { canReadPayroll, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { weekSignatures } from "@/lib/services/team/planning-signatures";
import { hourBankEnabled } from "@/lib/services/team/hour-bank";
import { clockedTimesForWeek, listShiftTemplates } from "@/lib/services/team/planning-rapide";
import { cumulativeBalances } from "@/lib/services/team/planning-cumuls";
import { planningFavoriteAbsences, prefillWeeklyRest } from "@/lib/services/team/planning-absences";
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

import { absenceSuites } from "@/lib/services/team/planning-absence-suite";
import { planningPanel } from "./panel";
import { shiftHelpers } from "./shift-cards";
type Params = Record<string, string | string[] | undefined>;
type Semaine = Awaited<ReturnType<typeof lecturesDeLaSemaine>>;
type Planning = Semaine["perf"]["week"];

/** Semaine, vue et jour demandés par l'adresse. */
function periodeAffichee(sp: Params, today: string, phone: boolean) {
  const monday = mondayOf(isDate(sp.semaine) ? sp.semaine : isDate(sp.jour) ? sp.jour : today);
  const vue: "jour" | "semaine" | "heures" =
    // Téléphone : un avis ou une alerte mène à une semaine sans dire la vue ; la grille n'y tient pas, on ouvre le jour.
    sp.vue === "jour" || (phone && !sp.vue) ? "jour" : sp.vue === "heures" ? "heures" : "semaine";
  const jour =
    isDate(sp.jour) && mondayOf(sp.jour) === monday
      ? sp.jour
      : monday <= today && today <= addDays(monday, 6)
        ? today
        : monday;
  return { monday, vue, jour };
}

async function lecturesDeLaSemaine(ctx: AccessContext, estId: string, monday: string, today: string) {
  // v0.572 : toutes les lectures de la semaine partent ensemble (avant : 4 vagues l'une après l'autre).
  const perfP = weekPerformance(ctx, estId, monday);
  const clockedP = clockedTimesForWeek(ctx, estId, monday);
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
    listShiftTemplates(ctx, estId),
    clockedP,
    cumulativeBalances(ctx, estId, monday),
    planningCostStrip(ctx, estId, monday),
    planningFavoriteAbsences(ctx, estId),
    hourBankEnabled(ctx, estId),
    weekSignatures(ctx, estId, monday),
    clockedP.then((c) => planningRealStrip(ctx, estId, monday, { today, clocked: c })),
    weatherForEstablishment(ctx, estId, monday, addDays(monday, 6)),
    /** Couverts de groupe (Club des restaurants) sous chaque jour : demandé explicitement par le porteur le 15/12/2026. */
    groupCoversForPlanning(ctx, estId, monday, addDays(monday, 6)),
    perfP.then((p) =>
      leaveBalancesFor(
        ctx,
        p.week.rows.map((r) => r.employee.id),
      ),
    ),
    // v0.764 : événements ponctuels à moins de 1 km (Paris) et occupation des hôtels de Paris (INSEE). Repères
    // d'appoint : une lecture en échec ne bloque jamais le planning (rien affiché).
    nearbyEventsFor(ctx, estId, monday, addDays(monday, 6)).catch(() => ({
      covered: false,
      byDay: new Map<string, DayEvents>(),
    })),
    parisHotelOccupancy().catch(() => null),
  ]);
  return {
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
  };
}

/** Groupes, météo et événements d'un jour, en petites pastilles. */
function pastilles({ groups, weather, events }: Pick<Semaine, "groups" | "weather" | "events">) {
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
  return { Groups, Weather, Events };
}

/** v0.375 : objectifs suivis au mois → totaux du mois civil (prévu et réel) dans la colonne de gauche du panneau. */
async function totauxDuMois(ctx: AccessContext, estId: string, monday: string, today: string, auMois: boolean) {
  const monthTotals = auMois
    ? await Promise.all([
        planningMonthTotals(ctx, estId, monday, { mode: "budget", today }),
        planningMonthTotals(ctx, estId, monday, {
          mode: "reel",
          today,
          clockedFor: (m) => clockedTimesForWeek(ctx, estId, m),
        }),
      ])
    : null;
  const monthLabel = monthTotals
    ? new Date(`${monthTotals[0].month}-15T12:00:00Z`).toLocaleDateString("fr-FR", { month: "long", timeZone: "UTC" })
    : "";
  return { monthTotals, monthLabel };
}

const salaries = (w: Planning) => [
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

function EtatPublication({ w }: { w: Planning }) {
  return w.status !== "brouillon" && w.publishedTeams ? (
    <Badge tone="warning">Publié pour {w.publishedTeams.join(", ")}</Badge>
  ) : w.status === "publie" ? (
    <Badge tone="success">Publié le {w.publishedAt!.toLocaleDateString("fr-FR", { timeZone: "Europe/Paris" })}</Badge>
  ) : w.status === "modifie" ? (
    <Badge tone="warning">Modifié depuis la publication</Badge>
  ) : (
    <Badge>Brouillon</Badge>
  );
}

const modeleAffiche = (t: Semaine["templates"][number]) => ({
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
});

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
  // Avant les lectures : un geste fait pendant qu'elles tournent n'a peut-être pas été vu.
  const vuA = new Date().toISOString();
  // RH-005 (audit 13/12/2026) : sur téléphone, /planning ouvre la vue Jour en cartes légères (pas la grille de 7 jours).
  const phone = await estTelephone();
  const { monday, vue, jour } = periodeAffichee(sp, today, phone);
  // v0.318 : jours « indisponible » de la fiche salarié → repos hebdomadaire posé d'avance (une seule fois, ensuite libre).
  await prefillWeeklyRest(s.ctx, est.id, monday, { today });
  const semaine = await lecturesDeLaSemaine(s.ctx, est.id, monday, today);
  const {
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
    hotels,
  } = semaine;
  const { Groups, Weather, Events } = pastilles(semaine);
  const { monthTotals, monthLabel } = await totauxDuMois(
    s.ctx,
    est.id,
    monday,
    today,
    strip.objectivePeriod === "mois",
  );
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
  // Absence longue posée sur un planning déjà fait : ses shifts des semaines suivantes se voient d'ici (tour 239).
  const absents = canManage ? await shiftsOfAbsentees(s.ctx, est.id, monday) : [];
  const ailleurs = await shiftsAilleurs(s.ctx, est.id, monday, {
    rows: w.rows.map((r) => r.employee.id),
    loanable: canManage ? w.loanable.map((x) => x.id) : [],
  });
  /** Dirigeants : aucun repos imposé entre deux journées. */
  const sansRepos = w.rows.filter((r) => r.contract?.kind === "dirigeant").map((r) => r.employee.id);
  /** Ses shifts de la semaine dans les autres restaurants : dits dans la case du jour (tour 244). */
  const awayOf = (empId: string) =>
    ailleurs.shifts.filter((x) => x.away && x.employeeId === empId && w.days.includes(x.date));
  const annonce = canManage && w.status === "modifie" ? await weekAnnounced(s.ctx, est.id, monday) : null;
  const c = { leaveRule, vuA, establishmentId: est.id, vue: month ? ("mois" as const) : vue };
  const employees = salaries(w);
  const allShifts = [...w.rows.flatMap((r) => r.shifts), ...w.unassigned];

  // Fenêtre d'édition complète (« Plus d'options ») : couleur, note, validation des heures réelles, absence sur plusieurs jours.
  const editShift = typeof sp.shift === "string" ? allShifts.find((x) => x.id === sp.shift) : undefined;
  const addFor = typeof sp.ajout === "string" ? sp.ajout : null;
  const absFor = typeof sp.absence === "string" ? w.rows.find((r) => r.employee.id === sp.absence) : undefined;
  const editDate = isDate(sp.date) ? sp.date : jour;
  // Longue absence : retirer d'un coup ce qu'il en reste, quand le salarié revient plus tôt (C02-279).
  const suites = canManage && absFor ? await absenceSuites(s.ctx, absFor.employee.id, editDate) : undefined;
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
    suites,
    editDate,
    employees,
    templates,
    today,
    clocked,
    restaurant: est.name,
    ailleurs,
    sansRepos,
  });

  const teamPublished = (t: string) => w.status !== "brouillon" && (!w.publishedTeams || w.publishedTeams.includes(t));
  const statusBadge = <EtatPublication w={w} />;
  const dayMinutes = (d: string) =>
    allShifts
      .filter((x) => x.date === d && x.employeeId && !w.idleShifts.has(x.id))
      .reduce((n, x) => n + workedMinutes(x), 0);
  const alertsBy = (empId: string) => w.alerts.filter((a) => a.employeeId === empId);

  const { workedWeek, card, clockedLine } = shiftHelpers({ allShifts, clocked, w });

  const weekLabel = `${fmtDay(monday)} - ${fmtDay(addDays(monday, 6), true)}`;
  const tplView = templates.map(modeleAffiche);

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
    absents,
    annonce,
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
    awayOf,
    ailleurs,
    sansRepos,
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
