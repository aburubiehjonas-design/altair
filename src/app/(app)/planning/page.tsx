import type { Metadata } from "next";
import { Hint } from "@/components/ui/hint";
import Link from "next/link";
import { headers } from "next/headers";
import {
  AlertTriangle,
  Check,
  ChevronLeft,
  ChevronRight,
  PenLine,
  Printer,
  TriangleAlert,
  UtensilsCrossed,
  X,
} from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { canReadPayroll, hasPermission } from "@/lib/auth/permissions";
import { weekSignatures } from "@/lib/services/team/planning-signatures";
import { hourBankEnabled } from "@/lib/services/team/hour-bank";
import {
  clockedTimesForWeek,
  cumulativeBalances,
  listShiftTemplates,
  planningFavoriteAbsences,
  prefillWeeklyRest,
  weekPerformance,
} from "@/lib/services/team/planning";
import { leaveBalancesFor } from "@/lib/services/team/leave";
import { planningCostStrip, planningMonthTotals, planningRealStrip } from "@/lib/services/team/planning-strip";
import { PlanningStatsDock, StatsDockToggle } from "@/components/planning/stats-dock";
import { DayWeatherBadge } from "@/components/planning/day-weather";
import { weatherForEstablishment } from "@/lib/services/steering/weather";
import { DayGroupsBadge } from "@/components/planning/day-groups";
import { groupCoversForPlanning } from "@/lib/services/marketing/group-bookings";
import { D, formatEUR, Money } from "@/lib/finance";
import {
  DAY_LABELS,
  absenceLabel,
  addDays,
  fmtHours,
  isoWeekNumber,
  mondayOf,
  realWorkedMinutes,
  shiftColor,
  shortDate,
  span,
  staffByHour,
  replacementCandidates,
  templateHours,
  workedMinutes,
} from "@/lib/team/planning";
import { todayParis } from "@/lib/web/scope";
import { notableDatesOn, publicHolidayOn, schoolHolidayOn, schoolZoneOf } from "@/lib/forecast/calendar";
import { Badge, Card, CardTitle, EmptyState, PageHeader, buttonClass } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { loadScope } from "../scope-data";
import {
  AbsenceEditor,
  BudgetForm,
  BulkDeleteForm,
  ShiftEditor,
  TeamPublishButton,
  ValidateDayButton,
  ValidationForm,
  WeekActions,
  DuplicateWeekButton,
  DayNoteForm,
} from "./editors";
import { DraggableAbsence, DraggableTemplate, TimelineBar } from "./dnd";
import {
  AbsenceBar,
  DayTrack,
  EmployeeSearch,
  EstablishmentSelect,
  GridCell,
  MoreMenu,
  PlanningGrid,
  WeekPicker,
  PlanningToast,
  SelectionBar,
  ShiftCard,
} from "./grid";
import { ValidatedMark } from "./validated-mark";
import { pluriel } from "@/lib/format/pluriel";

export const metadata: Metadata = { title: "Planning" };
const isDate = (v: unknown): v is string => typeof v === "string" && /^\d{4}-\d{2}-\d{2}$/.test(v);
/** 07:00 → 7h00, comme sur un planning papier. */
const hm = (t: string) => `${Number(t.slice(0, 2))}h${t.slice(3, 5)}`;
const signed = (m: number) => `${m > 0 ? "+" : m < 0 ? "-" : ""}${fmtHours(Math.abs(m))}`;
/** Écart pointé / prévu : « +03mn », « -1h14 ». */
const deltaLabel = (m: number) => {
  const a = Math.abs(m),
    s = m > 0 ? "+" : m < 0 ? "-" : "±";
  return a < 60
    ? `${s}${String(a).padStart(2, "0")}mn`
    : `${s}${Math.floor(a / 60)}h${String(a % 60).padStart(2, "0")}`;
};
const PART: Record<string, string> = { matin: " (matin)", apres_midi: " (après-midi)", journee: "" };
const DAY3 = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];
const norm = (s: string) => s.normalize("NFD").replace(/[̀-ͯ]/g, "").toLowerCase();
const fmtDay = (iso: string, withYear = false) =>
  new Date(`${iso}T12:00:00Z`).toLocaleDateString("fr-FR", {
    day: "numeric",
    month: "short",
    ...(withYear ? { year: "numeric" } : {}),
    timeZone: "UTC",
  });

export default async function PlanningPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
}) {
  const s = await requirePage("team.view");
  const sp = await searchParams;
  const scope = await loadScope(s.ctx, sp, { allowAll: false });
  const est = scope.establishments.find((e) => e.id === scope.selection) ?? scope.establishments[0];
  const zone = est ? schoolZoneOf(est.postalCode) : null;
  /** Jour férié, vacances scolaires (zone de l'établissement) et dates importantes, sous le jour de la grille. */
  const DayMarks = ({ date, first }: { date: string; first: boolean }) => {
    const ferie = publicHolidayOn(date),
      notable = notableDatesOn(date);
    // Vacances : une seule mention, au premier jour de la période dans la semaine affichée.
    const vacOn = (d: string) => (zone ? (schoolHolidayOn(d, zone) ?? null) : null);
    const vac = vacOn(date) && (first || vacOn(addDays(date, -1)) !== vacOn(date)) ? vacOn(date) : null;
    if (!ferie && !vac && !notable.length) return null;
    return (
      <div className="mt-1 flex flex-col items-center gap-0.5 text-xs font-medium leading-tight" data-day-marks={date}>
        {ferie && (
          <span className="rounded bg-danger/10 px-1.5 py-px text-danger" title="Jour férié">
            {ferie}
          </span>
        )}
        {notable.map((n) => (
          <span key={n} className="rounded bg-accent/10 px-1.5 py-px text-accent" title="Date importante">
            {n}
          </span>
        ))}
        {vac && (
          <span className="rounded bg-surface-3 px-1.5 py-px text-muted" title={`Vacances scolaires, zone ${zone}`}>
            {vac.replace("Vacances ", "Vac. ")} · {zone}
          </span>
        )}
      </div>
    );
  };
  if (!est)
    return (
      <>
        <PageHeader eyebrow="RH & Planning" title="Planning" />
        <EmptyState title="Aucun établissement">Créez d&apos;abord un établissement dans Administration.</EmptyState>
      </>
    );
  const today = todayParis();
  const monday = mondayOf(isDate(sp.semaine) ? sp.semaine : isDate(sp.jour) ? sp.jour : today);
  // RH-005 (audit 13/12/2026) : sur téléphone, /planning ouvre la vue Jour en cartes légères (pas la grille de 7 jours).
  const phone = /iPhone|iPod|Android.*Mobile|Windows Phone/i.test((await headers()).get("user-agent") ?? "");
  const vue =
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
  // Filtre d'équipe (salle, cuisine…) : même vue, une équipe ou toutes.
  const teamFilter = typeof sp.equipe === "string" && w.teams.includes(sp.equipe) ? sp.equipe : null;
  const shownTeams = teamFilter ? [teamFilter] : w.teams;
  const eq = teamFilter ? `&equipe=${encodeURIComponent(teamFilter)}` : "";
  const base = `/planning?e=${est.id}${eq}`;
  const weekHref = (m: string) =>
    `${base}&semaine=${m}${vue === "jour" ? `&vue=jour&jour=${addDays(m, (Date.parse(jour) - Date.parse(monday)) / 86_400_000)}` : vue === "heures" ? "&vue=heures" : ""}`;
  const c = { establishmentId: est.id, vue };
  const employees = w.rows
    .filter((r) => !r.employee.archivedAt)
    .map((r) => ({ id: r.employee.id, name: `${r.employee.firstName} ${r.employee.lastName}`, team: r.employee.team }));
  const allShifts = [...w.rows.flatMap((r) => r.shifts), ...w.unassigned];
  type Shift = (typeof allShifts)[number];

  // Fenêtre d'édition complète (« Plus d'options ») : couleur, note, validation des heures réelles, absence sur plusieurs jours.
  const editShift = typeof sp.shift === "string" ? allShifts.find((x) => x.id === sp.shift) : undefined;
  const addFor = typeof sp.ajout === "string" ? sp.ajout : null;
  const absFor = typeof sp.absence === "string" ? w.rows.find((r) => r.employee.id === sp.absence) : undefined;
  const editDate = isDate(sp.date) ? sp.date : jour;
  const closeHref =
    vue === "jour"
      ? `${base}&semaine=${monday}&vue=jour&jour=${jour}`
      : vue === "heures"
        ? `${base}&semaine=${monday}&vue=heures`
        : `${base}&semaine=${monday}`;
  const bulk = canManage && sp.panneau === "suppression";
  const modal = (title: string, body: React.ReactNode, wide = false) => (
    <div
      className="fixed inset-0 z-40 flex items-start justify-center overflow-y-auto bg-fg/15 p-4 pt-[8vh]"
      data-planning-modal
    >
      <Card className={cn("w-full", wide ? "max-w-4xl" : "max-w-2xl")}>
        <CardTitle
          action={
            <Link
              href={closeHref}
              scroll={false}
              aria-label="Fermer"
              className="rounded p-1 text-muted hover:bg-surface-2 hover:text-fg"
            >
              <X className="h-4 w-4" />
            </Link>
          }
        >
          {title}
        </CardTitle>
        {body}
      </Card>
    </div>
  );
  const panel = bulk
    ? modal(
        "Supprimer des shifts sur plusieurs personnes",
        <BulkDeleteForm
          c={c}
          employees={w.rows
            .filter((r) => shownTeams.includes(r.employee.team))
            .map((r) => ({
              id: r.employee.id,
              name: `${r.employee.firstName} ${r.employee.lastName}`,
              team: r.employee.team,
            }))}
          days={w.days.map((d, i) => ({ date: d, label: `${DAY_LABELS[i]} ${shortDate(d)}` }))}
        />,
        true,
      )
    : canManage && (editShift || addFor || absFor)
      ? modal(
          editShift
            ? "Modifier le shift"
            : absFor
              ? `Repos ou absence · ${absFor.employee.firstName} ${absFor.employee.lastName}`
              : "Nouveau shift",
          absFor ? (
            <AbsenceEditor
              c={c}
              employee={{ id: absFor.employee.id, name: absFor.employee.firstName }}
              date={editDate}
              existing={absFor.absences
                .filter((a) => a.date === editDate)
                .map((a) => ({ id: a.id, label: `${absenceLabel(a.kind)}${PART[a.part] ?? ""}` }))}
            />
          ) : (
            <>
              {editShift?.validatedAt && (
                <p className="mb-3 text-sm text-muted" data-testid="shift-validated">
                  Shift validé : vous pouvez le modifier ou le supprimer directement. Les nouveaux horaires remplacent
                  ses heures réelles (paie) et chaque changement est noté au journal.
                </p>
              )}
              <ShiftEditor
                c={c}
                employees={employees}
                teams={w.teams}
                shift={editShift}
                templates={templates.map((t) => ({
                  id: t.id,
                  name: t.name,
                  startTime: t.startTime,
                  endTime: t.endTime,
                  team: t.team,
                }))}
                defaults={
                  addFor
                    ? addFor.startsWith("equipe:")
                      ? { team: addFor.slice(7), date: editDate }
                      : { employeeId: addFor, date: editDate }
                    : undefined
                }
              />
              {editShift && editShift.employeeId && editShift.date <= today && (
                <div className="mt-4">
                  <ValidationForm c={c} shift={{ ...editShift, validated: !!editShift.validatedAt }} />
                </div>
              )}
            </>
          ),
        )
      : null;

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
    allShifts.filter((x) => x.date === d && x.employeeId).reduce((n, x) => n + workedMinutes(x), 0);
  const alertsBy = (empId: string) => w.alerts.filter((a) => a.employeeId === empId);

  /** Heures réelles d'un shift : validées, sinon pointées ce jour-là (seulement s'il n'y a qu'un shift ce jour, et pour les rôles qui voient la pointeuse). */
  const realOf = (x: Shift): { label: string; minutes: number } | null => {
    if (x.validatedAt) {
      if (x.noShow) return { label: "Absent", minutes: 0 };
      const m = realWorkedMinutes(x);
      return x.actualStart && x.actualEnd && m !== null
        ? { label: `${hm(x.actualStart)} - ${hm(x.actualEnd)}`, minutes: m }
        : null;
    }
    if (!x.employeeId || !clocked) return null;
    const same = allShifts.filter((y) => y.employeeId === x.employeeId && y.date === x.date);
    const c0 = clocked.get(`${x.employeeId}|${x.date}`);
    if (!c0 || same.length !== 1 || c0.minutes === null) return null;
    return {
      label: c0.label
        .replace(/(\d{2}):(\d{2})/g, (_m, h: string, mm: string) => `${Number(h)}h${mm}`)
        .replace(/–/g, " - "),
      minutes: c0.minutes,
    };
  };
  /**
   * Heures réalisées de la semaine : journée entièrement validée, sinon pointée (même règle que la paie, `chooseDayMinutes`,
   * RH-15 v0.542 ; le planning non confirmé n'y est pas compté puisqu'il s'agit d'heures réalisées).
   */
  const workedWeek = (empId: string) =>
    w.days.reduce((n, d) => {
      const sh = allShifts.filter((x) => x.employeeId === empId && x.date === d);
      if (sh.length && sh.every((x) => x.validatedAt))
        return n + sh.reduce((t, x) => t + (realWorkedMinutes(x) ?? 0), 0);
      return n + (clocked?.get(`${empId}|${d}`)?.minutes ?? 0);
    }, 0);

  const card = (x: Shift) => {
    const real = realOf(x),
      planned = workedMinutes(x),
      col = shiftColor(x);
    const title = `${x.tag ? `${x.tag} · ` : ""}${hm(x.startTime)} - ${hm(x.endTime)}${x.breakMinutes ? `, pause ${x.breakMinutes} min` : ""}${x.meals ? ` · ${x.meals} repas` : ""}${x.note ? ` · ${x.note}` : ""}`;
    return (
      <ShiftCard
        key={x.id}
        shift={{
          id: x.id,
          date: x.date,
          startTime: x.startTime,
          endTime: x.endTime,
          breakMinutes: x.breakMinutes,
          tag: x.tag,
          employeeId: x.employeeId,
          team: x.team,
          validated: !!x.validatedAt,
          title,
          meals: x.meals,
        }}
        className={cn("block rounded-md border border-l-[3px] px-1.5 py-1 text-xs leading-tight", col.cls)}
      >
        <span className="flex items-center justify-between gap-1">
          <span className="truncate font-semibold">
            {x.tag ?? "Shift"}
            {x.meals > 0 && !x.noShow && (
              <span
                className="ml-1"
                role="img"
                aria-label={`${x.meals} repas sur place (avantage en nature)`}
                title={`${x.meals} repas sur place (avantage en nature)`}
                data-shift-meal
              >
                <UtensilsCrossed aria-hidden className="inline h-3.5 w-3.5 -mt-0.5" />
                {x.meals > 1 ? `×${x.meals}` : ""}
              </span>
            )}
          </span>
          {x.validatedAt &&
            (x.noShow ? (
              <span className="text-danger" title="Absent">
                absent
              </span>
            ) : (
              <ValidatedMark />
            ))}
        </span>
        <span className="num block">
          {hm(x.startTime)} - {hm(x.endTime)}
          {x.breakMinutes ? ` (${x.breakMinutes}mn)` : ""}
        </span>
        {real && !x.noShow && (
          <span
            className="mt-0.5 flex flex-wrap items-center gap-1"
            data-real
            title="Heures réelles (pointées ou validées)"
          >
            <span className="num rounded bg-surface/80 px-1">{real.label}</span>
            <span
              className={cn(
                "num rounded px-1 font-semibold text-white",
                real.minutes - planned === 0 ? "bg-success" : "bg-fg/80",
              )}
            >
              {deltaLabel(real.minutes - planned)}
            </span>
          </span>
        )}
      </ShiftCard>
    );
  };

  /** Heures réellement pointées (pointeuse), dans la vue Jour : seulement pour les rôles qui voient la pointeuse. */
  const clockedLine = (empId: string, d: string) => {
    const c0 = clocked?.get(`${empId}|${d}`);
    if (!c0) return null;
    return (
      <p
        className="num text-xs leading-tight text-muted"
        data-clocked
        title="Heures réellement pointées (visible des responsables seulement)"
      >
        Pointé {c0.label}
        {c0.minutes !== null ? ` · ${fmtHours(c0.minutes)}` : ""}
      </p>
    );
  };

  const weekLabel = `${fmtDay(monday)} - ${fmtDay(addDays(monday, 6), true)}`;
  const seg = (on: boolean) =>
    cn(
      "rounded-lg px-3 py-1",
      on ? "bg-surface-3 font-semibold text-fg" : "text-muted hover:bg-surface-2 hover:text-fg",
    );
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
  }));

  return (
    <PlanningGrid
      establishmentId={est.id}
      canManage={canManage}
      templates={tplView}
      favoriteAbsences={favoriteAbsences}
      employees={employees}
      days={w.days.map((d, i) => ({ date: d, label: `${DAY_LABELS[i]} ${shortDate(d)}` }))}
      publishLabel={
        w.status === "brouillon"
          ? "Planning non publié"
          : w.status === "modifie"
            ? "Modifié depuis la publication"
            : w.publishedTeams
              ? `Publié pour ${w.publishedTeams.join(", ")}`
              : "Planning publié"
      }
      baseHref={`${base}&semaine=${monday}${vue === "jour" ? `&vue=jour&jour=${jour}` : vue === "heures" ? "&vue=heures" : ""}`}
    >
      <h1 className="sr-only">Planning</h1>
      <div className="mb-3 flex flex-wrap items-center gap-2" data-planning-toolbar>
        {/* v0.431 (audit R-08) puis lot 1 UX (Jonas 15/12) : sur téléphone, restaurant et recherche sur une ligne, puis les boutons
            d'un bord à l'autre, puis la semaine sur toute la largeur, sans vide à gauche ni à droite. */}
        {scope.establishments.length > 1 && (
          <EstablishmentSelect
            options={scope.establishments.map((e) => ({ id: e.id, name: e.name }))}
            value={est.id}
            hrefFor={Object.fromEntries(
              scope.establishments.map((e) => [
                e.id,
                `/planning?e=${e.id}&semaine=${monday}${vue !== "semaine" ? `&vue=${vue}` : ""}`,
              ]),
            )}
          />
        )}
        {vue === "semaine" && <EmployeeSearch />}
        <div className="order-3 flex items-center gap-1 sm:order-none max-sm:w-full max-sm:justify-between">
          <Link
            href={weekHref(addDays(monday, -7))}
            className={buttonClass("ghost", "sm") + " h-9 px-2"}
            aria-label="Semaine précédente"
          >
            <ChevronLeft className="h-4 w-4" />
          </Link>
          <WeekPicker label={weekLabel} value={vue === "jour" ? jour : monday} base={base} vue={vue} />
          <Link
            href={weekHref(addDays(monday, 7))}
            className={buttonClass("ghost", "sm") + " h-9 px-2"}
            aria-label="Semaine suivante"
          >
            <ChevronRight className="h-4 w-4" />
          </Link>
          <span className="hidden sm:inline-flex">
            <Link
              href={`${base}&semaine=${mondayOf(today)}${vue === "jour" ? `&vue=jour&jour=${today}` : ""}`}
              className={buttonClass("ghost", "sm") + " h-9"}
            >
              Aujourd&apos;hui
            </Link>
          </span>
        </div>
        <div className="hidden gap-1 rounded-btn border border-border bg-surface p-0.5 text-meta shadow-xs sm:flex">
          <Link
            href={`${base}&semaine=${monday}`}
            aria-current={vue === "semaine" ? "page" : undefined}
            className={seg(vue === "semaine")}
          >
            Semaine
          </Link>
          <Link
            href={`${base}&semaine=${monday}&vue=jour&jour=${jour}`}
            aria-current={vue === "jour" ? "page" : undefined}
            className={seg(vue === "jour")}
          >
            Jour
          </Link>
          {vue === "heures" && (
            <span aria-current="page" className={seg(true)}>
              Heures et budget
            </span>
          )}
        </div>
        <div className="ml-auto flex flex-wrap items-center gap-2 max-sm:ml-0 max-sm:w-full max-sm:flex-nowrap max-sm:[&>[data-week-actions]]:ml-auto">
          {vue === "semaine" && <SelectionBar />}
          <StatsDockToggle title={`Heures, coûts et productivité · semaine ${isoWeekNumber(monday)}`} />
          <a
            href={`/planning/pdf?e=${est.id}&semaine=${monday}${eq}`}
            target="_blank"
            rel="noopener"
            aria-label="Imprimer"
            title={`Imprimer${teamFilter ? ` (${teamFilter})` : ""}`}
            data-print
            className="hidden h-9 min-w-9 items-center justify-center gap-1.5 px-2 sm:inline-flex rounded-btn border border-border bg-surface text-meta font-semibold text-fg shadow-xs hover:bg-surface-2"
          >
            <Printer className="h-4 w-4" aria-hidden />
            <span className="hidden 2xl:inline">Imprimer</span>
          </a>
          <MoreMenu>
            <form
              action="/planning/export-mois"
              method="get"
              target="_blank"
              className="mb-1 space-y-1.5 border-b border-border px-2.5 pb-2 pt-1"
              data-month-export
            >
              <input type="hidden" name="e" value={est.id} />
              <label className="block text-xs text-muted" htmlFor="export-mois">
                Planning du mois (tableau)
              </label>
              <div className="flex gap-1.5">
                <input
                  id="export-mois"
                  type="month"
                  name="mois"
                  required
                  defaultValue={addDays(monday, 3).slice(0, 7)}
                  className="h-8 min-w-0 flex-1 rounded-lg border border-border bg-surface px-2 text-meta"
                />
                <button type="submit" className={buttonClass("primary", "sm") + " h-8"}>
                  PDF
                </button>
                <button
                  type="submit"
                  name="format"
                  value="xlsx"
                  className={buttonClass("secondary", "sm") + " h-8"}
                  data-month-export-xlsx
                >
                  Excel
                </button>
              </div>
            </form>
            {/* RHP-06 (v0.596) : un seul endroit pour envoyer à la comptable. Audit UX v0.625 (A2) : seulement pour qui
                peut lire la paie (le chef tombait sur « Accès refusé »). */}
            {canReadPayroll(s.ctx) && (
              <Link
                href={`/rh/fin-de-mois?e=${est.id}&mois=${addDays(monday, 3).slice(0, 7)}`}
                className="block rounded-lg px-2.5 py-1.5 font-medium hover:bg-surface-2"
                data-month-close-link
              >
                Envoyer à la comptable (Fin de mois)
              </Link>
            )}
            {canManage && <DuplicateWeekButton c={c} week={monday} />}
            <Link href={`/planning/modeles?e=${est.id}`} className="block rounded-lg px-2.5 py-1.5 hover:bg-surface-2">
              Horaires types
            </Link>
            <Link
              href={`/planning/bande-heures?e=${est.id}`}
              className="block rounded-lg px-2.5 py-1.5 hover:bg-surface-2"
              data-hour-bank-link
            >
              Bande d&apos;heures{hourBank ? "" : " (désactivée)"}
            </Link>
            <Link
              href={`/planning/proposition?e=${est.id}&semaine=${monday}`}
              className="block rounded-lg px-2.5 py-1.5 hover:bg-surface-2"
              data-auto-planning-link
            >
              Planning proposé
            </Link>
            {canManage && (
              <Link
                href={`${base}&semaine=${monday}&panneau=suppression${vue !== "semaine" ? `&vue=${vue}` : ""}`}
                scroll={false}
                className="block rounded-lg px-2.5 py-1.5 hover:bg-surface-2"
              >
                Supprimer sur plusieurs jours
              </Link>
            )}
            {w.hasPublishedPdf && (
              <a
                href={`/planning/pdf?e=${est.id}&semaine=${monday}&publie=1`}
                target="_blank"
                rel="noopener"
                className="block rounded-lg px-2.5 py-1.5 hover:bg-surface-2"
                data-published-pdf
              >
                PDF publié
              </a>
            )}
            <div className="mt-1 border-t border-border pt-1">
              <p className="px-2.5 py-1 text-xs text-muted">Équipe affichée</p>
              <Link
                href={`/planning?e=${est.id}&semaine=${monday}${vue !== "semaine" ? `&vue=${vue}` : ""}`}
                aria-current={!teamFilter ? "page" : undefined}
                className={cn("block rounded-lg px-2.5 py-1.5 hover:bg-surface-2", !teamFilter && "font-semibold")}
              >
                Toutes les équipes
              </Link>
              {w.teams.map((t) => (
                <Link
                  key={t}
                  href={`/planning?e=${est.id}&semaine=${monday}&equipe=${encodeURIComponent(t)}${vue !== "semaine" ? `&vue=${vue}` : ""}`}
                  aria-current={teamFilter === t ? "page" : undefined}
                  className={cn(
                    "flex items-center gap-2 rounded-lg px-2.5 py-1.5 hover:bg-surface-2",
                    teamFilter === t && "font-semibold",
                  )}
                >
                  <span aria-hidden className={cn("h-2.5 w-2.5 rounded-full border", shiftColor({ team: t }).cls)} />
                  {t}
                </Link>
              ))}
            </div>
          </MoreMenu>
          {/* UX-31 (lot 4) : les alertes de la semaine à côté de « Publier », pas seulement sous la grille (rappel, jamais bloquant). */}
          {w.alerts.length > 0 && (
            <a
              href="#alertes"
              className="inline-flex h-9 items-center gap-1.5 rounded-btn border border-danger/25 bg-danger/8 px-3 text-meta font-semibold text-danger hover:bg-danger/12 print:hidden"
              data-week-alerts
              title="Voir les alertes de la semaine (repos, durées…) : elles ne bloquent pas la publication"
            >
              <AlertTriangle className="h-4 w-4" aria-hidden />
              {w.alerts.length}
              <span className="max-sm:sr-only"> alerte{w.alerts.length > 1 ? "s" : ""}</span>
            </a>
          )}
          {canManage && (
            <Link
              href={`/planning/signatures?e=${est.id}&periode=semaine&debut=${monday}`}
              className="hidden h-9 items-center sm:inline-flex gap-1.5 rounded-btn border border-border bg-surface px-3 text-meta font-semibold text-fg shadow-xs hover:bg-surface-2 print:hidden"
              data-send-signature
            >
              <PenLine className="h-4 w-4" aria-hidden />
              Envoyer à signer
            </Link>
          )}
          {canManage && <WeekActions c={c} week={monday} published={w.status !== "brouillon"} />}
        </div>
      </div>
      {
        <p className="mb-2 flex flex-wrap items-center gap-x-4 gap-y-1 text-xs" data-week-status>
          {statusBadge}
          {w.unassigned.length > 0 && (
            <span className="text-warning">{pluriel(w.unassigned.length, "shift")} non assigné(s)</span>
          )}
          {w.alerts.length > 0 && (
            <a href="#alertes" className="inline-flex min-h-6 items-center text-danger hover:underline">
              {pluriel(w.alerts.length, "alerte")}
            </a>
          )}
          {sigs.size > 0 &&
            (() => {
              const signed = [...sigs.values()].filter((v) => v.status === "signe").length;
              return (
                <span className={signed === sigs.size ? "text-success" : "text-muted"} data-signatures-summary>
                  {signed === sigs.size ? (
                    <>
                      <Check aria-hidden className="inline h-4 w-4 -mt-0.5" /> Tous les horaires de la semaine sont
                      signés
                    </>
                  ) : (
                    <>
                      <PenLine aria-hidden className="inline h-4 w-4 -mt-0.5" /> {signed}/{sigs.size}{" "}
                      {signed > 1 ? "signés" : "signé"}
                    </>
                  )}
                </span>
              );
            })()}
        </p>
      }
      {canManage && unsigned.length > 0 && (
        <div
          className="mb-2 rounded-xl border border-wait-line-3 bg-wait-cream px-3 py-2 text-meta text-wait-ink print:hidden"
          data-signatures-alert
        >
          {unsigned.length === 1
            ? "1 salarié n'a pas encore signé"
            : `${unsigned.length} salariés n'ont pas encore signé`}{" "}
          ses horaires de la semaine :{" "}
          {w.rows
            .filter((r) => unsigned.includes(r.employee.id))
            .map((r) => `${r.employee.firstName} ${r.employee.lastName.slice(0, 1)}.`)
            .join(", ")}{" "}
          <Link
            href={`/planning/signatures?e=${est.id}&periode=semaine&debut=${monday}`}
            className="font-bold underline"
          >
            Relancer
          </Link>
        </div>
      )}
      {canManage && vue === "semaine" && (templates.length > 0 || favoriteAbsences.length > 0) && (
        <div className="mb-2 hidden flex-wrap items-center gap-1.5 text-xs sm:flex print:hidden" data-template-palette>
          <span className="text-muted">Glisser sur la grille :</span>
          {templates.map((t) => (
            <DraggableTemplate
              key={t.id}
              id={t.id}
              title={`${templateHours(t)}${t.breakMinutes ? `, pause ${t.breakMinutes} min` : ""}${t.meals ? ", repas sur place compris" : ""}`}
              className={cn("rounded-md border px-2 py-0.5", shiftColor({ color: t.color, team: t.team ?? "" }).cls)}
            >
              {t.name}{" "}
              <span className="num text-muted">
                {hm(t.startTime)}–{hm(t.endTime)}
              </span>
              {t.meals > 0 && (
                <span role="img" aria-label="repas sur place compris">
                  {" "}
                  <UtensilsCrossed aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" />
                </span>
              )}
            </DraggableTemplate>
          ))}
          {/* v0.318 : absences en favori (Repos hebdomadaire par défaut), à glisser sur la case d'un salarié. */}
          {favoriteAbsences.map((k) => (
            <DraggableAbsence
              key={k}
              kind={k}
              title="Glisser sur la case d'un salarié"
              className={cn(
                "rounded-md border px-2 py-0.5 font-semibold",
                k === "repos_hebdo" ? "border-fg/20 bg-fg/70 text-bg" : "border-border bg-surface-2 text-fg",
              )}
            >
              ★ {absenceLabel(k)}
            </DraggableAbsence>
          ))}
          <Link
            href={`/planning/modeles?e=${est.id}`}
            className="ml-1 text-muted underline-offset-2 hover:text-fg hover:underline"
          >
            Gérer les favoris
          </Link>
        </div>
      )}

      {panel}
      <PlanningToast />

      {!w.rows.length && !w.unassigned.length ? (
        <EmptyState
          title="Personne à planifier"
          action={
            canManage ? (
              <Link href="/equipe/nouveau" className={buttonClass("secondary", "sm")}>
                Créer une fiche salarié
              </Link>
            ) : undefined
          }
        >
          Le planning affiche les salariés de {est.name} sous contrat cette semaine.
        </EmptyState>
      ) : vue === "semaine" ? (
        <div
          className="overflow-x-auto rounded-tile border border-border bg-surface"
          tabIndex={0}
          role="region"
          aria-label="Planning de la semaine (défilement horizontal)"
        >
          <table className="w-full min-w-[760px] table-fixed border-collapse text-sm" data-planning-grid>
            <thead>
              <tr className="border-b border-border bg-surface-2/60 text-meta">
                <th className="sticky left-0 z-10 w-40 bg-surface-2 px-3 py-2 text-left xl:w-56">
                  <span className="num rounded bg-fg px-1.5 py-0.5 text-xs font-semibold text-bg" data-week-number>
                    S. {isoWeekNumber(monday)}
                  </span>
                  <Hint
                    className="ml-1.5"
                    text="Sous chaque nom : « Prévu » : heures planifiées ; « Fait » : heures réalisées (validées, sinon pointées) ; puis l'écart avec le contrat. « Bande » ou « Cumul » : écart cumulé depuis le 1er janvier ; « RC » : repos compensateur ; triangle : alertes de la semaine."
                  />
                </th>
                {w.days.map((d, i) => (
                  <th key={d} className="border-l border-border/60 px-2 py-2 text-center font-medium text-fg/80">
                    <Link
                      href={`${base}&semaine=${monday}&vue=jour&jour=${d}`}
                      title={`Voir le ${DAY_LABELS[i]!.toLowerCase()} ${shortDate(d)} · ${fmtHours(dayMinutes(d))} planifiées`}
                      className={cn(
                        "inline-flex items-center gap-1.5 rounded-full px-3 py-0.5",
                        d === today ? "bg-accent text-white" : "hover:bg-surface-3",
                      )}
                    >
                      {DAY3[i]} <span className="num font-semibold">{Number(d.slice(8, 10))}</span>
                    </Link>
                    <div className="mt-1 flex justify-center">
                      <Weather date={d} />
                    </div>
                    <div className="mt-1 flex justify-center empty:hidden">
                      <Groups date={d} />
                    </div>
                    <DayMarks date={d} first={i === 0} />
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {/* v0.268 : « Notes et événements » de retour sous les dates (demande du porteur du 08/12) ; les notes déjà saisies réapparaissent. */}
              {(canManage || Object.keys(w.notes).length > 0) && (
                <tr className="border-b border-border/60 align-top" data-notes-row>
                  <td className="sticky left-0 z-10 bg-surface px-3 py-1.5 text-xs text-muted">Notes du jour</td>
                  {w.days.map((d) => (
                    <td key={d} className={cn("border-l border-border/60 px-1 py-1", w.notes[d] && "bg-wait-soft")}>
                      {canManage ? (
                        <DayNoteForm c={c} date={d} text={w.notes[d] ?? ""} />
                      ) : (
                        <p className="text-xs" data-day-note>
                          {w.notes[d]}
                        </p>
                      )}
                    </td>
                  ))}
                </tr>
              )}
              {shownTeams.map((team) => (
                <TeamRows key={team} team={team} />
              ))}
            </tbody>
          </table>
        </div>
      ) : vue === "jour" ? (
        <DayView />
      ) : (
        <HoursView />
      )}

      <PlanningStatsDock
        title={`Heures, coûts et productivité · semaine ${isoWeekNumber(monday)}`}
        weekNumber={isoWeekNumber(monday)}
        establishmentId={est.id}
        monday={monday}
        today={today}
        canManage={canManage}
        budget={strip}
        real={realStrip}
        dayInputs={strip.dayInputs}
        detailHref={`${base}&semaine=${monday}&vue=heures`}
        objectives={{
          maxCostPct: strip.maxCostPct,
          minProductivity: strip.minProductivity,
          maxWeeklyHours: strip.maxWeeklyHours,
          maxWeeklyCost: strip.maxWeeklyCost,
          weekSales: strip.weekSalesInput,
          maxMonthlyHours: strip.maxMonthlyHours,
          maxMonthlyCost: strip.maxMonthlyCost,
        }}
        period={strip.objectivePeriod}
        month={
          monthTotals
            ? {
                label: monthLabel.charAt(0).toUpperCase() + monthLabel.slice(1),
                budget: monthTotals[0].cell,
                real: monthTotals[1].cell,
              }
            : null
        }
        realNote={`Réel : ventes de la caisse${hasPermission(s.ctx, "sales.view") ? "" : " (non visibles pour votre rôle)"}, heures des shifts validés${clocked ? ", sinon pointées" : ""}.`}
      />

      {w.alerts.length > 0 && (
        <section id="alertes" className="mt-5 scroll-mt-24 rounded-tile border border-border bg-surface p-4">
          <h2 className="mb-2 text-meta font-semibold text-fg">Alertes de la semaine</h2>
          <ul className="space-y-1 text-meta">
            {w.alerts.map((a, i) => {
              const r = w.rows.find((x) => x.employee.id === a.employeeId);
              return (
                <li key={i} className="flex items-start gap-2">
                  <AlertTriangle
                    className={cn("mt-0.5 h-4 w-4 shrink-0", a.level === "danger" ? "text-danger" : "text-warning")}
                  />
                  <span>
                    <span className="font-medium">
                      {r?.employee.firstName} {r?.employee.lastName}
                    </span>{" "}
                    : {a.message}
                    {a.rule && <Hint rule={a.rule} className="ml-1.5" />}
                  </span>
                </li>
              );
            })}
          </ul>
        </section>
      )}
    </PlanningGrid>
  );

  function TeamRows({ team }: { team: string }) {
    const rows = w.rows.filter((r) => r.employee.team === team);
    const open = w.unassigned.filter((x) => x.team === team);
    return (
      <>
        <tr className="border-y border-border bg-surface-2/50" data-team-row={team}>
          <td colSpan={8} className="px-3 py-1.5">
            <div className="flex flex-wrap items-center gap-3 text-meta">
              <span className={cn("h-2.5 w-2.5 rounded-full border", shiftColor({ team }).cls)} aria-hidden />
              <span className="font-semibold">{team}</span>
              <span className="num text-xs text-muted">
                {rows.length} pers. · {fmtHours(rows.reduce((n, r) => n + r.minutes, 0))}
              </span>
              <span
                className={cn("text-xs", teamPublished(team) ? "text-success" : "text-muted")}
                data-team-status={team}
              >
                {teamPublished(team) ? "Publié" : "Non publié"}
              </span>
              {canManage && (
                <span className="ml-auto">
                  <TeamPublishButton c={c} week={monday} team={team} published={teamPublished(team)} />
                </span>
              )}
            </div>
          </td>
        </tr>
        {(open.length > 0 || canManage) && (
          <tr className="border-b border-border/60 align-top" data-unassigned-row={team}>
            {/* v0.431 (audit R-06) : vide, la ligne reste une fine zone de dépôt au lieu de 64 px. */}
            <td
              className={cn(
                "sticky left-0 z-10 bg-surface px-3 text-muted",
                open.length ? "py-2 text-xs" : "py-0.5 text-xs",
              )}
            >
              Non assignés
            </td>
            {w.days.map((d) => (
              <GridCell
                key={d}
                compact={!open.length}
                cell={{
                  employeeId: null,
                  employeeName: null,
                  team,
                  date: d,
                  dateLabel: shortDate(d),
                  hasAbsence: false,
                }}
                disabled={!canManage}
                className={cn("border-l border-border/60 px-1", open.length ? "py-1" : "py-0")}
              >
                {open.filter((x) => x.date === d).map(card)}
              </GridCell>
            ))}
          </tr>
        )}
        {rows.map((r) => {
          const al = alertsBy(r.employee.id);
          const name = `${r.employee.firstName} ${r.employee.lastName}`;
          const b = balances.get(r.employee.id);
          const rc = leave.get(r.employee.id)?.rc;
          const worked = workedWeek(r.employee.id);
          const initials = `${r.employee.firstName[0] ?? ""}${r.employee.lastName[0] ?? ""}`.toUpperCase();
          return (
            <tr key={r.employee.id} className="border-b border-border/60 align-top" data-employee-name={norm(name)}>
              <td className="sticky left-0 z-10 bg-surface px-3 py-1.5">
                <div className="flex items-start gap-2">
                  <span
                    aria-hidden
                    className={cn(
                      "mt-0.5 hidden h-6 w-6 xl:grid shrink-0 place-items-center rounded-full border text-xs font-semibold",
                      shiftColor({ team }).cls,
                    )}
                  >
                    {initials}
                  </span>
                  <div className="min-w-0">
                    <Link
                      href={`/equipe/${r.employee.id}`}
                      className="block truncate py-0.5 font-medium text-accent hover:underline"
                    >
                      {r.employee.firstName} {r.employee.lastName.toUpperCase()}
                    </Link>
                    {/* v0.431 (audit R-06) : compteurs, alertes et signature sur une seule ligne (2 lignes par salarié au lieu de 4). */}
                    <p
                      className="num mt-0.5 flex flex-wrap items-center gap-1 text-xs text-muted"
                      data-employee-counters
                    >
                      <span title="Heures planifiées cette semaine">
                        {/* RHP-14 (v0.596) : un mot court plutôt que des barres à deviner. */}
                        Prévu {fmtHours(r.minutes)}
                      </span>
                      <span aria-hidden>·</span>
                      <span title="Heures réalisées (validées, sinon pointées)">Fait {fmtHours(worked)}</span>
                      <span aria-hidden>·</span>
                      {r.diffMinutes !== null ? (
                        <span
                          title={`Écart avec le contrat (${fmtHours(r.contractMinutes!)} par semaine)`}
                          className={cn(
                            "rounded-full px-1.5 font-semibold",
                            r.diffMinutes > 0
                              ? "bg-warning/12 text-warning"
                              : r.diffMinutes < 0
                                ? "bg-danger/12 text-danger"
                                : "bg-success/12 text-success",
                          )}
                        >
                          {signed(r.diffMinutes)}
                        </span>
                      ) : (
                        <span title="Durée du contrat inconnue">contrat ?</span>
                      )}
                      {b && hourBank ? (
                        <Link
                          href={`/planning/bande-heures?e=${est!.id}&salarie=${r.employee.id}`}
                          title="Bande d'heures : solde cumulé depuis le 1er janvier"
                          className="hover:text-fg hover:underline"
                          data-cumul
                        >
                          Bande {signed(b.minutes)}
                        </Link>
                      ) : b ? (
                        <span
                          title={`Compteur : écart cumulé avec le contrat depuis le ${b.since.split("-").reverse().join("/")} (heures validées, sinon planifiées). Indicateur de gestion, pas la paie.`}
                          data-cumul
                        >
                          Cumul {signed(b.minutes)}
                        </span>
                      ) : null}
                      {rc?.enabled && (
                        <span title="Solde de repos compensateur" data-rc>
                          RC {signed(rc.balanceMin)}
                        </span>
                      )}
                      {al.length > 0 && (
                        <span className="font-semibold text-danger" title={al.map((a) => a.message).join("\n")}>
                          <TriangleAlert aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" /> {al.length}
                        </span>
                      )}
                      {(() => {
                        const sg = sigs.get(r.employee.id);
                        if (!sg) return null;
                        const when = sg.signedAt?.toLocaleString("fr-FR", {
                          timeZone: "Europe/Paris",
                          weekday: "short",
                          hour: "2-digit",
                          minute: "2-digit",
                        });
                        const badge = "rounded-full px-1.5 text-xs font-semibold";
                        if (sg.status === "signe")
                          return (
                            <span
                              className={cn(badge, "bg-ok-soft text-ok")}
                              data-signature="signe"
                              title={sg.via === "mois" ? "Horaires signés (mois)" : `Horaires signés ${when}`}
                            >
                              ✓ Signé
                            </span>
                          );
                        if (sg.status === "a_resigner")
                          return (
                            <span
                              className={cn(badge, "bg-ko-soft text-ko")}
                              data-signature="a_resigner"
                              title="Planning modifié après la signature"
                            >
                              À re-signer
                            </span>
                          );
                        if (sg.status === "envoye")
                          return (
                            <span
                              className={cn(badge, "bg-wait-tint text-wait-ink")}
                              data-signature="envoye"
                              title="Envoyé à signer, pas encore signé"
                            >
                              À signer
                            </span>
                          );
                        return (
                          <span className="sr-only" data-signature="non_envoye">
                            Pas encore envoyé à signer
                          </span>
                        );
                      })()}
                    </p>
                  </div>
                </div>
              </td>
              {w.days.map((d) => {
                const abs = r.absences.filter((a) => a.date === d);
                const sh = r.shifts.filter((x) => x.date === d);
                const noContract = !r.contractByDay[d];
                return (
                  <GridCell
                    key={d}
                    cell={{
                      employeeId: r.employee.id,
                      employeeName: name,
                      team,
                      date: d,
                      dateLabel: shortDate(d),
                      hasAbsence: abs.length > 0,
                    }}
                    disabled={!canManage || noContract}
                    className={cn("border-l border-border/60 px-1 py-1", noContract && "bg-surface-2/40")}
                  >
                    {abs.map((a) => {
                      // Bande d'absence : les jours consécutifs du même type se lisent comme une seule bande (« Congé payé (5 jours) ») et se déplacent ensemble.
                      const same = (dd: string) =>
                        r.absences.find((x) => x.date === dd && x.kind === a.kind && x.part === a.part);
                      const first = !same(addDays(d, -1)),
                        last = !same(addDays(d, 1));
                      let start = d;
                      while (same(addDays(start, -1))) start = addDays(start, -1);
                      const ids: string[] = [];
                      for (let dd = start; same(dd); dd = addDays(dd, 1)) ids.push(same(dd)!.id);
                      const label = `${absenceLabel(a.kind)}${PART[a.part] ?? ""}`;
                      return (
                        <AbsenceBar
                          key={a.id}
                          a={{
                            ids,
                            date: d,
                            label,
                            first,
                            last,
                            employeeId: r.employee.id,
                            employeeName: name,
                            kind: a.kind,
                          }}
                          className={cn(
                            "-mx-1 truncate px-1.5 py-0.5 text-xs font-semibold",
                            a.kind === "repos_hebdo"
                              ? "bg-fg/70 text-bg"
                              : /conge|cp/i.test(a.kind)
                                ? "bg-success text-white"
                                : "bg-warning text-white",
                            first && "ml-0 rounded-l-md",
                            last && "mr-0 rounded-r-md",
                          )}
                        >
                          {first ? (
                            `${label}${ids.length > 1 ? ` (${ids.length} jours)` : ""}`
                          ) : (
                            <span className="opacity-0">.</span>
                          )}
                        </AbsenceBar>
                      );
                    })}
                    {sh.map(card)}
                    {/* v0.283 : jour de fin du contrat (hors avenant) affiché sur la ligne du salarié. */}
                    {r.contractByDay[d]?.endDate === d &&
                      r.contractByDay[d]?.endReason !== "avenant" &&
                      !r.contractByDay[addDays(d, 1)] && (
                        <p
                          className="mt-0.5 rounded bg-danger/10 px-1 text-xs font-semibold text-danger"
                          data-contract-end
                          title="Dernier jour du contrat : plus de shift après cette date"
                        >
                          Fin de contrat
                        </p>
                      )}
                  </GridCell>
                );
              })}
            </tr>
          );
        })}
        {w.hidden.some((h) => h.team === team) && (
          <tr className="border-b border-border/60" data-hidden-employees>
            <td colSpan={w.days.length + 1} className="px-3 py-1.5 text-xs text-muted">
              Masqués du planning :{" "}
              {w.hidden
                .filter((h) => h.team === team)
                .map((h, i) => (
                  <span key={h.id}>
                    {i > 0 && ", "}
                    <Link href={`/equipe/${h.id}`} className="hover:text-fg">
                      {h.name}
                    </Link>
                  </span>
                ))}
            </td>
          </tr>
        )}
      </>
    );
  }

  /** Téléphone (RH-005) : la journée en cartes, une ligne par personne, boutons de 44 px ; toucher un horaire l'ouvre. */
  /**
   * Audit RH R-21 : présents heure par heure sur la journée (équipes affichées), pour voir d'un coup d'œil un creux ou un
   * trop-plein. Plus la case est foncée, plus il y a de monde ; « + N » = shifts encore à pourvoir.
   */
  function StaffStrip({ compact = false }: { compact?: boolean }) {
    const shown = new Set(shownTeams);
    const slots = staffByHour(
      allShifts.filter((x) => x.date === jour && shown.has(x.team)),
      6,
      26,
    );
    const used = slots.filter((x) => x.count || x.open);
    if (!used.length) return null;
    const max = Math.max(...slots.map((x) => x.count), 1);
    const first = compact ? slots.indexOf(used[0]!) : 0,
      last = compact ? slots.indexOf(used[used.length - 1]!) : slots.length - 1;
    const view = slots.slice(first, last + 1);
    const tone = (n: number) =>
      !n
        ? "bg-surface-2 text-muted"
        : n / max > 0.75
          ? "bg-navy-2 text-white"
          : n / max > 0.4
            ? "bg-navy-3 text-white"
            : "bg-navy-soft text-navy-2";
    const title = (x: (typeof slots)[number]) =>
      `${x.hour % 24}h-${(x.hour + 1) % 24}h : ${pluriel(x.count, "présent")}${
        Object.keys(x.teams).length
          ? ` (${Object.entries(x.teams)
              .map(([t, n]) => `${t} ${n}`)
              .join(", ")})`
          : ""
      }${x.open ? `, ${x.open} à pourvoir` : ""}`;
    const cells = (
      <div className="grid gap-px" style={{ gridTemplateColumns: `repeat(${view.length}, minmax(0, 1fr))` }}>
        {view.map((x) => (
          <div
            key={x.hour}
            title={title(x)}
            data-staff-hour={x.hour}
            data-staff-count={x.count}
            className={cn(
              "num flex min-h-8 flex-col items-center justify-center rounded-sm text-xs font-semibold leading-none",
              tone(x.count),
            )}
          >
            <span>{x.count}</span>
            {x.open > 0 && <span className="mt-0.5 text-xs font-medium opacity-80">+{x.open}</span>}
          </div>
        ))}
      </div>
    );
    if (compact)
      return (
        <section className="mb-4" data-staff-strip aria-label="Présents par heure">
          <p className="mb-1 text-meta font-semibold text-muted">Présents par heure</p>
          {cells}
          <div className="num mt-0.5 flex justify-between text-xs text-muted">
            <span>{view[0]!.hour % 24}h</span>
            <span>{(view[view.length - 1]!.hour + 1) % 24}h</span>
          </div>
        </section>
      );
    return (
      <div className="mb-5 grid grid-cols-[9rem_1fr] items-center gap-2 text-xs" data-staff-strip>
        <span className="font-semibold text-fg">Présents par heure</span>
        {cells}
      </div>
    );
  }

  /** B2 (audit UX 19/12) : qui peut remplacer ce jour-là, d'un geste vers l'ajout de son shift. */
  function Replacements({ team }: { team: string }) {
    const free = replacementCandidates(w.rows, allShifts, jour, team);
    if (!free.length) return null;
    return (
      <span className="flex w-full flex-wrap items-center gap-1.5 text-meta text-muted" data-replacements>
        Libres :
        {free.map((f) => (
          <Link
            key={f.id}
            href={`${base}&semaine=${monday}&vue=jour&jour=${jour}&ajout=${f.id}&date=${jour}`}
            scroll={false}
            className="inline-flex min-h-11 items-center rounded-full border border-border bg-surface px-3 font-semibold text-accent"
          >
            {f.name}
          </Link>
        ))}
      </span>
    );
  }

  function PhoneDay() {
    const dayShifts = allShifts.filter((x) => x.date === jour);
    const here = `${base}&semaine=${monday}&vue=jour&jour=${jour}`;
    const tap = "flex min-h-11 items-center rounded-xl border px-3 text-sm font-semibold";
    return (
      <div data-phone-day>
        <nav className="-mx-1 mb-3 flex gap-1 overflow-x-auto px-1 pb-1" aria-label="Jours de la semaine">
          {w.days.map((d, i) => (
            <Link
              key={d}
              href={`${base}&semaine=${monday}&vue=jour&jour=${d}`}
              aria-current={d === jour ? "page" : undefined}
              className={cn(
                "flex min-h-11 min-w-11 shrink-0 flex-col items-center justify-center rounded-xl px-2 text-xs font-medium",
                d === jour ? "bg-accent text-white" : "bg-surface text-muted",
              )}
            >
              <span>{DAY_LABELS[i]!.slice(0, 3)}</span>
              <span className="num font-semibold">{Number(d.slice(8, 10))}</span>
            </Link>
          ))}
        </nav>
        <p className="mb-3 flex items-center justify-between gap-2 text-meta text-muted">
          <span>
            {pluriel(dayShifts.length, "shift")} · {fmtHours(dayMinutes(jour))}
          </span>
          <span className="flex items-center gap-2">
            <Groups date={jour} />
            <Weather date={jour} className="text-meta" />
          </span>
        </p>
        <StaffStrip compact />
        <div className="space-y-4">
          {shownTeams.map((team) => {
            const people = w.rows.filter((r) => r.employee.team === team && !r.employee.archivedAt);
            const open = dayShifts.filter((x) => x.team === team && !x.employeeId);
            if (!people.length && !open.length) return null;
            return (
              <section key={team}>
                <h3 className="mb-1.5 text-meta font-semibold text-muted">{team}</h3>
                <ul className="divide-y divide-border rounded-2xl border border-border bg-surface">
                  {people.map((r) => {
                    const mine = dayShifts
                      .filter((x) => x.employeeId === r.employee.id)
                      .sort((a, b) => a.startTime.localeCompare(b.startTime));
                    const abs = r.absences
                      .filter((a) => a.date === jour)
                      .map((a) => absenceLabel(a.kind))
                      .join(", ");
                    const alert = w.alerts.some(
                      (a) => a.employeeId === r.employee.id && (a.date === jour || a.date === null),
                    );
                    return (
                      <li
                        key={r.employee.id}
                        className="flex flex-wrap items-center gap-2 px-3 py-2"
                        data-phone-row={r.employee.id}
                      >
                        {/* RHP-13 (v0.596) : le prénom reste lisible ; les shifts passent à la ligne s'il le faut. */}
                        <span className="min-w-[7rem] flex-1 truncate text-sm">
                          {r.employee.firstName} {r.employee.lastName.slice(0, 1)}.
                          {alert && (
                            <AlertTriangle className="ml-1 inline h-3.5 w-3.5 text-warning" aria-label="Alerte" />
                          )}
                        </span>
                        {mine.map((x) =>
                          canManage ? (
                            <Link
                              key={x.id}
                              href={`${here}&shift=${x.id}`}
                              scroll={false}
                              className={cn(tap, shiftColor(x).cls)}
                            >
                              {hm(x.startTime)}-{hm(x.endTime)}
                            </Link>
                          ) : (
                            <span key={x.id} className={cn(tap, shiftColor(x).cls)}>
                              {hm(x.startTime)}-{hm(x.endTime)}
                            </span>
                          ),
                        )}
                        {!mine.length && abs && <span className="text-meta text-muted">{abs}</span>}
                        {canManage && !mine.length && abs && <Replacements team={team} />}
                        {!mine.length && !abs && !canManage && <span className="text-meta text-muted">Repos</span>}
                        {canManage && (
                          <Link
                            href={`${here}&ajout=${r.employee.id}&date=${jour}`}
                            scroll={false}
                            aria-label={`Ajouter un shift à ${r.employee.firstName}`}
                            className={cn(tap, "w-11 justify-center border-border text-lg text-accent")}
                          >
                            +
                          </Link>
                        )}
                      </li>
                    );
                  })}
                  {open.map((x) => (
                    <li key={x.id} className="flex flex-wrap items-center gap-2 px-3 py-2">
                      <span className="flex-1 text-sm text-warning">À pourvoir</span>
                      {canManage && <Replacements team={team} />}
                      {canManage ? (
                        <Link href={`${here}&shift=${x.id}`} scroll={false} className={cn(tap, shiftColor(x).cls)}>
                          {hm(x.startTime)}-{hm(x.endTime)}
                        </Link>
                      ) : (
                        <span className={cn(tap, shiftColor(x).cls)}>
                          {hm(x.startTime)}-{hm(x.endTime)}
                        </span>
                      )}
                    </li>
                  ))}
                </ul>
              </section>
            );
          })}
        </div>
      </div>
    );
  }

  function DayView() {
    if (phone) return <PhoneDay />;
    // Frise de 6 h à 2 h du matin, une ligne par salarié (v0.285) : glisser sur une zone vide dessine un shift,
    // glisser une barre la décale, ses bords changent le début ou la fin. Enregistré au lâcher.
    const from = 6 * 60,
      to = 26 * 60;
    const dayShifts = allShifts.filter((x) => x.date === jour);
    const dayLabel = `${DAY_LABELS[w.days.indexOf(jour)]?.toLowerCase()} ${shortDate(jour)}`;
    const bar = (x: Shift) => {
      const sp2 = span(x);
      return (
        <TimelineBar
          key={x.id}
          id={x.id}
          href={`${base}&semaine=${monday}&vue=jour&jour=${jour}&shift=${x.id}`}
          start={sp2.start}
          end={sp2.end}
          from={from}
          to={to}
          label={`${hm(x.startTime)} - ${hm(x.endTime)}${x.tag ? ` · ${x.tag}` : ""}`}
          className={shiftColor(x).cls}
          canEdit={canManage}
          validated={!!x.validatedAt && !x.noShow}
        />
      );
    };
    const axis = (
      <div className="grid grid-cols-[9rem_1fr] gap-2 text-xs text-muted" aria-hidden>
        <span />
        <div className="num relative h-4">
          {[6, 8, 10, 12, 14, 16, 18, 20, 22, 24, 26].map((h) => (
            <span
              key={h}
              className="absolute -translate-x-1/2"
              style={{ left: `${((h * 60 - from) / (to - from)) * 100}%` }}
            >
              {h % 24}h
            </span>
          ))}
        </div>
      </div>
    );
    return (
      <Card>
        <div className="mb-4 flex flex-wrap gap-1">
          {w.days.map((d, i) => (
            <Link
              key={d}
              href={`${base}&semaine=${monday}&vue=jour&jour=${d}`}
              aria-current={d === jour ? "page" : undefined}
              className={cn(
                "rounded-lg px-2.5 py-1 text-xs font-medium",
                d === jour ? "bg-accent text-white shadow-accent" : "text-muted hover:bg-surface-2 hover:text-fg",
              )}
            >
              {DAY_LABELS[i]!.slice(0, 3)} {shortDate(d)}
            </Link>
          ))}
        </div>
        <CardTitle
          hint={`${pluriel(dayShifts.length, "shift")} · ${fmtHours(dayMinutes(jour))}`}
          action={
            <span className="flex items-center gap-2">
              <Groups date={jour} />
              <Weather date={jour} className="text-meta" />
            </span>
          }
        >
          Qui travaille le {dayLabel}
        </CardTitle>
        <StaffStrip />
        {canManage && (
          <p className="mb-3 text-xs text-muted" data-day-help>
            Glissez sur une ligne vide pour dessiner un shift, glissez une barre pour la décaler, tirez ses bords pour
            changer le début ou la fin. Tout s&apos;enregistre au lâcher.
          </p>
        )}
        <div className="space-y-5" data-day-view>
          {shownTeams.map((team) => {
            const people = w.rows.filter((r) => r.employee.team === team && !r.employee.archivedAt);
            const open = dayShifts
              .filter((x) => x.team === team && !x.employeeId)
              .sort((a, b) => a.startTime.localeCompare(b.startTime));
            if (!people.length && !open.length && !canManage) return null;
            return (
              <div key={team}>
                <h3 className="mb-1 text-meta font-semibold text-fg">{team}</h3>
                {axis}
                <div className="mt-1 space-y-1.5">
                  {people.map((r) => {
                    const name = `${r.employee.firstName} ${r.employee.lastName}`;
                    const mine = dayShifts.filter((x) => x.employeeId === r.employee.id);
                    const abs = r.absences
                      .filter((a) => a.date === jour)
                      .map((a) => `${absenceLabel(a.kind)}${PART[a.part] ?? ""}`)
                      .join(", ");
                    return (
                      <div
                        key={r.employee.id}
                        className="grid grid-cols-[9rem_1fr] items-center gap-2 text-xs"
                        data-day-row={r.employee.id}
                      >
                        <span className="truncate" title={name}>
                          {name}
                        </span>
                        <DayTrack
                          cell={{
                            employeeId: r.employee.id,
                            employeeName: name,
                            team,
                            date: jour,
                            dateLabel: shortDate(jour),
                            hasAbsence: !!abs,
                          }}
                          from={from}
                          to={to}
                          note={abs && !mine.length ? abs : null}
                        >
                          {mine.map(bar)}
                        </DayTrack>
                        {clocked?.get(`${r.employee.id}|${jour}`) && (
                          <>
                            <span />
                            <div className="-mt-1">{clockedLine(r.employee.id, jour)}</div>
                          </>
                        )}
                      </div>
                    );
                  })}
                  {open.map((x) => (
                    <div key={x.id} className="grid grid-cols-[9rem_1fr] items-center gap-2 text-xs">
                      <span className="truncate text-warning">À pourvoir</span>
                      <DayTrack
                        cell={{
                          employeeId: null,
                          employeeName: null,
                          team,
                          date: jour,
                          dateLabel: shortDate(jour),
                          hasAbsence: false,
                        }}
                        from={from}
                        to={to}
                      >
                        {bar(x)}
                      </DayTrack>
                    </div>
                  ))}
                  {canManage && (
                    <div
                      className="grid grid-cols-[9rem_1fr] items-center gap-2 text-xs"
                      data-day-row={`equipe:${team}`}
                    >
                      <span className="truncate text-muted">+ Shift à pourvoir</span>
                      <DayTrack
                        cell={{
                          employeeId: null,
                          employeeName: null,
                          team,
                          date: jour,
                          dateLabel: shortDate(jour),
                          hasAbsence: false,
                        }}
                        from={from}
                        to={to}
                      />
                    </div>
                  )}
                </div>
              </div>
            );
          })}
        </div>
      </Card>
    );
  }

  function HoursView() {
    const eur = (d: D | null) => (d ? formatEUR(Money.of(d.toFixed(2))) : "Donnée manquante");
    const pct = (d: D | null) => (d ? `${d.toString().replace(".", ",")} %` : "Donnée manquante");
    const eph = (d: D | null) => (d ? `${formatEUR(Money.of(d.toFixed(2)))}/h` : "Donnée manquante");
    const t = perf.totals,
      f = perf.forecast;
    const missingSales = perf.canSales ? "Aucune vente importée" : "Ventes non visibles avec votre rôle";
    return (
      <div className="space-y-6">
        <div className="grid gap-4 md:grid-cols-4">
          {[
            {
              label: "Chiffre d'affaires HT",
              prev: f.salesHt ? eur(f.salesHt) : "Non saisi",
              real: t.salesHt ? eur(t.salesHt) : missingSales,
              hint: perf.salesDaysCount ? `${pluriel(perf.salesDaysCount, "jour importé")}` : "",
            },
            {
              label: "Heures",
              prev: f.hoursMinutes !== null ? fmtHours(f.hoursMinutes) : "Non saisi",
              real: `${fmtHours(t.allValidated ? t.realMinutes : t.plannedMinutes)}`,
              hint: t.allValidated
                ? "réelles (tout est validé)"
                : `planifiées · ${t.validatedShifts}/${pluriel(t.shifts, "shift validé")}`,
            },
            {
              label: "Productivité (CA HT / heure)",
              prev: f.productivity ? eph(f.productivity) : "Donnée manquante",
              real: eph(t.productivity),
              hint: "",
            },
            {
              label: "Coût brut en % du CA",
              prev: f.costPct ? pct(f.costPct) : "Donnée manquante",
              real: pct(t.costPct),
              hint: `coût brut estimé ${eur(t.allValidated ? t.realCost : t.plannedCost)} · chargé ${perf.loaded.coefficient ? `${eur(t.allValidated ? perf.loaded.real : perf.loaded.planned)} (charges ${perf.loaded.coefficient.replace(/\.?0+$/, "").replace(".", ",")} %, à valider par l'expert-comptable)` : "Donnée manquante : coefficient de charges à saisir dans RH › Masse salariale"}`,
            },
          ].map((k) => (
            <Card key={k.label}>
              <p className="text-meta font-medium text-muted">{k.label}</p>
              <p className="num mt-2 text-h3 font-bold leading-tight tracking-[-0.03em] text-fg">{k.real}</p>
              <p className="num mt-1 text-xs text-muted">Prévu : {k.prev}</p>
              {k.hint && <p className="mt-1 text-xs text-muted">{k.hint}</p>}
            </Card>
          ))}
        </div>
        {canManage && (
          <Card>
            <CardTitle hint="Sert à comparer le prévu au réel ; le CA réel vient des ventes importées">
              Budget de la semaine
            </CardTitle>
            <BudgetForm
              c={c}
              week={monday}
              salesForecastHt={w.budget.salesForecastHt ? w.budget.salesForecastHt.toFixed(2).replace(".", ",") : ""}
              hoursBudget={w.budget.hoursBudget ? w.budget.hoursBudget.toString().replace(".", ",") : ""}
            />
          </Card>
        )}
        <Card className="overflow-x-auto" tabIndex={0} role="region" aria-label="Jour par jour (défilement horizontal)">
          <CardTitle hint="Coût brut estimé = heures × taux horaire du contrat, hors charges, majorations et primes. Estimation de gestion, pas la paie.">
            Jour par jour
          </CardTitle>
          <table className="w-full min-w-[860px] border-separate border-spacing-0 text-sm [&_th]:border-b [&_th]:border-border [&_th]:bg-surface-2/70 [&_th]:px-3 [&_th]:py-2.5 [&_th]:text-left [&_th]:text-xs [&_th]:font-semibold [&_th]:text-muted [&_th:first-child]:rounded-l-lg [&_th:last-child]:rounded-r-lg [&_td]:border-b [&_td]:border-border/70 [&_td]:px-3 [&_td]:py-3 [&_tbody_tr:last-child_td]:border-b-0 [&_tbody_tr]:transition-colors [&_tbody_tr:hover_td]:bg-surface-2/50">
            <thead>
              <tr>
                <th>Jour</th>
                <th className="!text-right">Planifié</th>
                <th className="!text-right">Réel</th>
                <th>Validation</th>
                <th className="!text-right">CA HT</th>
                <th className="!text-right">Coût brut</th>
                <th className="!text-right">€ / h</th>
                <th className="!text-right">% du CA</th>
              </tr>
            </thead>
            <tbody>
              {perf.days.map((d, i) => {
                const pending = d.shiftCount - d.validatedCount;
                return (
                  <tr key={d.date}>
                    <td>
                      {DAY_LABELS[i]} {shortDate(d.date)}
                    </td>
                    <td className="num text-right">{fmtHours(d.plannedMinutes)}</td>
                    <td className="num text-right">{d.realMinutes !== null ? fmtHours(d.realMinutes) : "—"}</td>
                    <td className="text-xs">
                      {!d.shiftCount ? (
                        <span className="text-muted">Aucun shift</span>
                      ) : d.allValidated ? (
                        <span className="text-success">Tout validé</span>
                      ) : d.date > today ? (
                        <span className="text-muted">À venir</span>
                      ) : canManage ? (
                        <ValidateDayButton c={c} date={d.date} pending={pending} />
                      ) : (
                        <span className="text-warning">{pending} à valider</span>
                      )}
                    </td>
                    <td className="num text-right">
                      {d.salesHt ? eur(d.salesHt) : <span className="text-muted">Donnée manquante</span>}
                    </td>
                    <td className="num text-right">{eur(d.allValidated ? d.realCost : d.plannedCost)}</td>
                    <td className="num text-right">{d.productivity ? eph(d.productivity) : "—"}</td>
                    <td className="num text-right">{d.costPct ? pct(d.costPct) : "—"}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </Card>
        <Card className="overflow-x-auto" tabIndex={0} role="region" aria-label="Par salarié (défilement horizontal)">
          <CardTitle>Par salarié</CardTitle>
          <table className="w-full min-w-[720px] border-separate border-spacing-0 text-sm [&_th]:border-b [&_th]:border-border [&_th]:bg-surface-2/70 [&_th]:px-3 [&_th]:py-2.5 [&_th]:text-left [&_th]:text-xs [&_th]:font-semibold [&_th]:text-muted [&_th:first-child]:rounded-l-lg [&_th:last-child]:rounded-r-lg [&_td]:border-b [&_td]:border-border/70 [&_td]:px-3 [&_td]:py-3 [&_tbody_tr:last-child_td]:border-b-0 [&_tbody_tr]:transition-colors [&_tbody_tr:hover_td]:bg-surface-2/50">
            <thead>
              <tr>
                <th>Salarié</th>
                <th className="!text-right">Contrat</th>
                <th className="!text-right">Planifié</th>
                <th className="!text-right">Réel validé</th>
                <th className="!text-right">Shifts validés</th>
                <th className="!text-right">Repas</th>
                <th className="!text-right">Coût brut estimé</th>
              </tr>
            </thead>
            <tbody>
              {w.rows.map((r) => (
                <tr key={r.employee.id}>
                  <td>
                    {r.employee.firstName} {r.employee.lastName}
                    <span className="ml-1 text-xs text-muted">{r.employee.team}</span>
                  </td>
                  <td className="num text-right">{r.contractMinutes !== null ? fmtHours(r.contractMinutes) : "—"}</td>
                  <td className="num text-right">{fmtHours(r.minutes)}</td>
                  <td className="num text-right">{r.validated ? fmtHours(r.realMinutes) : "—"}</td>
                  <td className="num text-right">
                    {r.validated}/{r.shifts.length}
                  </td>
                  <td className="num text-right">{r.meals || "—"}</td>
                  <td className="num text-right">{r.cost ? eur(r.cost) : "Donnée manquante"}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </Card>
      </div>
    );
  }
}
