import Link from "next/link";
import { CalendarPlus } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { contractDates, isNewcomer, myEmployee, myLongLeave, startsOn } from "@/lib/services/team/my-employee";
import { inMyCalendar, myNightShiftOver, myPlanningWeek } from "@/lib/services/team/employee-mon-planning";
import { addDays, fmtHours, mondayOf } from "@/lib/team/planning";
import { parisHHMM } from "@/lib/team/clock";
import { runningNightShift } from "@/lib/team/night-shift";
import { contractEndedBefore, isActiveOn } from "@/lib/team/hr";
import { myLastDay } from "@/lib/services/team/depart-annonce";
import { todayParis } from "@/lib/web/scope";
import { Alert } from "@/components/ui/primitives";
import { myPendingSignatures } from "@/lib/services/team/planning-signatures-salarie";
import { isPlanningOnly } from "@/lib/team/access-parts";
import { myCounters, myWeekMinutes } from "@/lib/services/team/my-counters";
import { daysLabel } from "@/lib/team/planning-notices";
import { myQuizStatus } from "@/lib/services/administratif/administratif-qcm";
import { myMissingFields } from "@/lib/services/account/onboarding";
import { logged } from "@/lib/fallback";
import { isCalendarDay } from "@/lib/format/date-heure";
import { NotLinked } from "@/components/team/my-space/not-linked";
import { Compteurs, tuiles } from "./compteurs";
import {
  ArriveeProchaine,
  DernierJour,
  LongueAbsence,
  FicheACompleter,
  PlanningsASigner,
  RappelQcm,
  ServiceEnCours,
} from "./rappels";
import { EnRetard } from "./retard";
import { PremiereSemaineVide, SansPlanning } from "./sans-planning";
import { ChoixSemaine, Jour } from "./semaine";

/**
 * Application salarié « Mon planning » (v0.235) : ses shifts et absences de la semaine publiée, semaine par semaine.
 * Ni collègues, ni documents, ni messages : le planning seulement (demande du porteur, 06/12/2026).
 */
export default async function MyPlanningApp({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const s = await requirePage("self.view");
  const sp = await searchParams;
  const today = todayParis();
  const date = sp.date && isCalendarDay(sp.date) ? sp.date : today;
  const me = await myEmployee(s.ctx);
  if (!me) {
    return <NotLinked title="Mon planning" />;
  }
  const [w, pending, counters, quiz, contracts, missing, leave] = await Promise.all([
    myPlanningWeek(s.ctx, date),
    myPendingSignatures(s.ctx),
    myCounters(s.ctx, { today }),
    myQuizStatus(s.ctx).catch(logged("mon-planning", null)),
    contractDates(s.ctx.organizationId, me.id),
    myMissingFields(s.ctx).catch(logged("mon-planning", null)),
    myLongLeave(me, today).catch(logged("mon-planning", null)),
  ]);
  const arrival = startsOn(contracts, today);
  const lastDay = await myLastDay(me, contracts, today).catch(logged("mon-planning", null));
  // Après minuit, le service d'hier soir encore en cours. Dans la nuit de dimanche à lundi, il est dans l'autre semaine.
  const hhmm = parisHHMM(new Date());
  const lateShift =
    sp.date || hhmm >= "12:00"
      ? null
      : runningNightShift(
          mondayOf(today) === today
            ? await myPlanningWeek(s.ctx, addDays(today, -1)).then((x) => x.shifts, logged("mon-planning", []))
            : w.shifts,
          today,
          hhmm,
        );
  const night =
    lateShift && !(await myNightShiftOver(s.ctx, lateShift).catch(logged("mon-planning", false))) ? lateShift : null;
  const changed = new Set(w.myChange?.days ?? []);
  const atParis = (d: Date) =>
    d
      .toLocaleString("fr-FR", {
        timeZone: "Europe/Paris",
        day: "2-digit",
        month: "2-digit",
        hour: "2-digit",
        minute: "2-digit",
      })
      .replace(" ", " à ");
  const tiles = tuiles(counters);
  const toSign = pending.filter((p) => !(p.upToDate && p.signedAt));
  const monday = mondayOf(date);
  const thisWeek = monday === mondayOf(today);
  // Une absence constatée ou un service écourté restait compté en entier ici, et pas dans « Mes heures » (tour 59).
  const weekMinutes = w.published
    ? ((await myWeekMinutes(s.ctx, monday, { month: counters?.month, today })) ?? w.minutes)
    : w.minutes;
  return (
    <>
      <h1 className="mb-3 text-h3 font-bold tracking-[-0.02em] text-fg">Bonjour {w.firstName}</h1>
      {arrival && mondayOf(date) < mondayOf(arrival) && <ArriveeProchaine day={arrival} />}
      {leave && <LongueAbsence leave={leave} />}
      {lastDay && <DernierJour day={lastDay} today={today} />}
      {!!missing?.length && !me.archivedAt && isNewcomer(contracts, today) && (
        <FicheACompleter count={missing.length} />
      )}
      {night && <ServiceEnCours night={night} />}
      {thisWeek && <EnRetard ctx={s.ctx} />}
      {toSign.length > 0 && <PlanningsASigner toSign={toSign} />}
      {quiz && <RappelQcm quiz={quiz} />}
      {tiles.length > 0 && <Compteurs tiles={tiles} />}
      <ChoixSemaine today={today} monday={monday} thisWeek={thisWeek} />

      {!w.published ? (
        <SansPlanning
          ctx={s.ctx}
          monday={monday}
          today={today}
          atWork={!me.archivedAt && contracts.some((c) => isActiveOn(c, today))}
        />
      ) : (
        <>
          <PremiereSemaineVide w={w} contracts={contracts} today={today} />
          {!w.ownPublished && (
            <div className="mb-4" data-own-unpublished>
              <Alert tone="info" title="Le planning de votre restaurant n'est pas encore publié">
                Seuls vos shifts déjà publiés sont affichés : les autres jours peuvent encore changer.
              </Alert>
            </div>
          )}
          {w.myChange && (
            <div className="mb-4" data-my-change>
              <Alert tone="warning" title={`Horaires modifiés le ${atParis(w.myChange.at)}`}>
                {daysLabel(w.myChange.days).replace(/\. /g, ".\u00a0")}
              </Alert>
            </div>
          )}
          {/* Sept colonnes sur grand écran seulement : sur tablette, l'horaire tenait sur trois lignes et le poste débordait. */}
          <ul
            className="space-y-1.5 min-[1100px]:grid min-[1100px]:grid-cols-7 min-[1100px]:gap-2 min-[1100px]:space-y-0"
            data-my-planning
          >
            {w.days.map((d, i) => (
              <Jour
                key={d}
                w={w}
                d={d}
                i={i}
                today={today}
                changed={changed}
                avant={w.myChange?.avant[d]}
                ended={contractEndedBefore(contracts, d)}
              />
            ))}
          </ul>
          {/* v0.276 : compte « Espace salarié » (pas « Mon espace » seul) : le planning de l'équipe reste consultable. */}
          {!isPlanningOnly(s.ctx) && (
            <p className="mt-1 text-center text-sm">
              <Link
                href={`/mon-planning/equipe?vue=semaine&date=${monday}`}
                className="inline-flex min-h-11 items-center px-3 font-medium text-accent"
              >
                Voir le planning de l&apos;équipe
              </Link>
            </p>
          )}
          <p className="mt-1 text-center text-sm text-muted" data-week-total>
            Total de la semaine : <strong className="text-fg">{fmtHours(weekMinutes)}</strong>
            {weekMinutes !== w.minutes && <span data-week-planned> ({fmtHours(w.minutes)} au planning)</span>}
          </p>
          {/* v0.632 (audit RH, lot 3) : la semaine en cours et les 4 suivantes dans l'agenda du téléphone, rappel 1 h avant. Pas pour une semaine passée ni sans shift : le fichier serait vide. */}
          {w.shifts.length > 0 && inMyCalendar(monday, today) && (
            <p className="text-center text-sm">
              {/* eslint-disable-next-line @next/next/no-html-link-for-pages -- fichier .ics servi par une route, pas une page */}
              <a
                href="/mon-planning/agenda"
                className="inline-flex min-h-11 items-center gap-1.5 px-3 font-medium text-accent"
                data-agenda
              >
                <CalendarPlus className="h-4 w-4" aria-hidden />
                Ajouter mes shifts à l&apos;agenda du téléphone
              </a>
            </p>
          )}
          {/* L'agenda garde l'ancienne heure, et son rappel, tant que le fichier n'est pas repris (tour 139). */}
          {w.myChange && inMyCalendar(monday, today) && (
            <p className="px-4 text-center text-xs text-muted" data-agenda-refaire>
              Déjà dans votre agenda ? Ajoutez-les à nouveau : il garde les anciens horaires. Un jour retiré
              s&apos;efface à la main.
            </p>
          )}
        </>
      )}
    </>
  );
}
