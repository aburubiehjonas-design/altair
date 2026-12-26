import Link from "next/link";
import { CalendarPlus, CheckCircle2, ChevronLeft, ChevronRight, ListChecks, PenLine, Pin, X } from "lucide-react";
import { requirePage } from "@/lib/auth/session";
import { myEmployee } from "@/lib/services/team/my-employee";
import { myNightShiftOver, myPlanningWeek } from "@/lib/services/team/employee-mon-planning";
import { DAY_LABELS, absenceLabel, addDays, fmtHours, mondayOf, shortDate } from "@/lib/team/planning";
import { parisHHMM } from "@/lib/team/clock";
import { runningNightShift } from "@/lib/team/night-shift";
import { todayParis } from "@/lib/web/scope";
import { Alert, Badge, EmptyState } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { myPendingSignatures } from "@/lib/services/team/planning-signatures";
import { isPlanningOnly } from "@/lib/team/access-parts";
import { myCounters, myWeekMinutes } from "@/lib/services/team/my-counters";
import { daysLabel } from "@/lib/team/planning-notices";
import { fmtDays, isNegative } from "@/lib/team/leave";
import { myQuizStatus } from "@/lib/services/administratif/administratif-qcm";
import { fmtMark } from "@/lib/administratif/sales-steps";
import { logged } from "@/lib/fallback";
import { signedHours } from "./heures/format";
import { isCalendarDay } from "@/lib/format/date-heure";
import { NotLinked } from "@/components/team/my-space/not-linked";

const PART: Record<string, string> = { matin: " (matin)", apres_midi: " (après-midi)", journee: "" };
const navBtn =
  "grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-border bg-surface text-fg shadow-xs hover:border-border-strong hover:bg-surface-2";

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
  const [w, pending, counters, quiz] = await Promise.all([
    myPlanningWeek(s.ctx, date),
    myPendingSignatures(s.ctx),
    myCounters(s.ctx, { today }),
    myQuizStatus(s.ctx).catch(logged("mon-planning", null)),
  ]);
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
  // v0.395 : compteurs du salarié en un coup d'œil (détail dans l'onglet Heures).
  const tiles: { label: string; value: string; sub: string; tone?: "danger" }[] = [];
  if (counters?.month) {
    const m = counters.month;
    // Audit RH R-15 : rien de publié ce mois → heures du contrat plutôt que « 0 h ».
    const pending = m.total === 0 && m.unpublished > 0 && m.contractMonth !== null;
    tiles.push({
      // v0.679 : le mois en titre (« Heures décembre » était coupé sur iPhone), « heures » passe dessous.
      label: (() => {
        const mo = m.label.split(" ")[0] ?? "";
        return mo.charAt(0).toUpperCase() + mo.slice(1);
      })(),
      value: fmtHours(pending ? m.contractMonth! : m.total),
      sub: pending
        ? "heures au contrat"
        : m.validated
          ? `${fmtHours(m.validated)} validées`
          : m.clocked && !m.planned
            ? "heures pointées"
            : "heures prévues",
    });
  }
  if (counters?.bank)
    tiles.push({
      label: "Bande d'heures",
      value: signedHours(counters.bank.balance),
      sub: `au ${shortDate(counters.bank.until)}`,
    });
  if (counters?.leave?.cp.eligible)
    tiles.push({
      label: "Congés",
      value: fmtDays(counters.leave.cp.total),
      sub: "disponibles",
      tone: isNegative(counters.leave.cp.total) ? "danger" : undefined,
    });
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
      {night && (
        <div className="mb-3 rounded-2xl border border-accent/40 bg-accent/5 px-4 py-2.5 text-sm" data-night-shift>
          <p className="font-semibold text-fg">Votre service en cours</p>
          <p className="text-xs text-muted">
            Depuis hier {night.startTime}, fin prévue à {night.endTime}
            {night.place ? ` (en prêt : ${night.place})` : ""}
          </p>
        </div>
      )}
      {/* v0.272 : périodes envoyées à signer par le responsable. */}
      {toSign.length > 0 && (
        <Link
          href="/mon-planning/signer"
          className="mb-4 flex items-center justify-between gap-3 rounded-2xl border border-accent/40 bg-accent/5 px-4 py-3 text-sm font-semibold text-fg"
          data-to-sign
        >
          <span>
            <PenLine aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" />{" "}
            {toSign.length === 1 ? `Votre ${toSign[0]!.label} est à signer` : `${toSign.length} plannings à signer`}
          </span>
          <ChevronRight className="h-4 w-4 text-accent" aria-hidden />
        </Link>
      )}
      {/* v0.804 : QCM des étapes de vente, ouvert pendant le service. */}
      {quiz && (
        <Link
          href={quiz.state === "note" ? "/mon-planning/documents" : "/mon-planning/qcm"}
          className={cn(
            "mb-3 flex items-center gap-3 rounded-2xl border px-4 py-2.5 text-sm",
            quiz.state === "ouvert" || quiz.state === "note"
              ? "border-accent/40 bg-accent/5"
              : "border-border bg-surface",
          )}
          data-my-quiz={quiz.state}
        >
          <ListChecks aria-hidden className="h-5 w-5 shrink-0 text-accent" />
          <span className="min-w-0 flex-1">
            <span className="block font-semibold text-fg">
              {quiz.state === "fait"
                ? `QCM : ${fmtMark(quiz.mark)} / 20`
                : quiz.state === "note"
                  ? "Note sur les QCM à signer"
                  : `QCM à faire, ${quiz.size} questions`}
            </span>
            {quiz.state !== "ouvert" && (
              <span className="block text-xs text-muted">
                {quiz.state === "fait"
                  ? "Voir la correction"
                  : quiz.state === "note"
                    ? "Dans Documents, avant le premier QCM"
                    : "Il s'ouvre quand vous avez pointé"}
              </span>
            )}
          </span>
          <ChevronRight className="h-4 w-4 shrink-0 text-accent" aria-hidden />
        </Link>
      )}
      {tiles.length > 0 && (
        <div className="@container mb-3">
          <Link
            href="/mon-planning/heures"
            className={cn(
              "grid gap-2 @max-[15rem]:grid-cols-1",
              tiles.length === 3 ? "grid-cols-3" : tiles.length === 2 ? "grid-cols-2" : "grid-cols-1",
            )}
            data-my-counters
            aria-label="Voir mes heures et compteurs"
          >
            {/* 320 px : « 195h55 » passait à la ligne au milieu du nombre. */}
            {tiles.map((t) => (
              <span
                key={t.label}
                className="min-w-0 rounded-2xl border border-border bg-surface px-3 py-2 @max-[20rem]:px-2 shadow-xs hover:border-border-strong"
              >
                <span className="block truncate text-xs font-medium text-muted">{t.label}</span>
                <span
                  className={cn(
                    "num block whitespace-nowrap text-lg font-bold leading-tight tracking-[-0.02em] @max-[20rem]:text-base",
                    t.tone === "danger" ? "text-danger" : "text-fg",
                  )}
                >
                  {t.value}
                </span>
                <span className="block truncate text-xs text-muted">{t.sub}</span>
              </span>
            ))}
          </Link>
        </div>
      )}
      <div className="@container mb-3">
        <div className="flex items-center gap-2 @max-[15rem]:flex-wrap @max-[15rem]:justify-between">
          <Link href={`/mon-planning?date=${addDays(monday, -7)}`} className={navBtn} aria-label="Semaine précédente">
            <ChevronLeft className="h-4 w-4" />
          </Link>
          <div className="min-w-0 flex-1 text-center @max-[15rem]:-order-1 @max-[15rem]:basis-full">
            <p className="text-sm font-semibold text-fg">
              Semaine du {shortDate(monday)} au {shortDate(addDays(monday, 6))}
            </p>
            {thisWeek ? (
              <p className="text-xs text-muted">Cette semaine</p>
            ) : (
              <Link
                href="/mon-planning"
                className="-my-3 inline-flex min-h-11 items-center px-3 text-xs font-medium text-accent"
              >
                Revenir à cette semaine
              </Link>
            )}
          </div>
          <Link href={`/mon-planning?date=${addDays(monday, 7)}`} className={navBtn} aria-label="Semaine suivante">
            <ChevronRight className="h-4 w-4" />
          </Link>
        </div>
      </div>

      {!w.published ? (
        <EmptyState title={monday < mondayOf(today) ? "Pas de planning publié" : "Planning pas encore publié"}>
          {monday < mondayOf(today)
            ? "Aucun planning n'a été publié pour cette semaine passée."
            : "Votre responsable n'a pas encore publié le planning de cette semaine."}
        </EmptyState>
      ) : (
        <>
          {!w.ownPublished && (
            <div className="mb-4" data-own-unpublished>
              <Alert tone="info" title="Le planning de votre restaurant n'est pas encore publié">
                Seuls vos shifts en prêt sont affichés : les autres jours peuvent encore changer.
              </Alert>
            </div>
          )}
          {w.myChange && (
            <div className="mb-4" data-my-change>
              <Alert tone="warning" title={`Horaires modifiés le ${atParis(w.myChange.at)}`}>
                {daysLabel(w.myChange.days)}
              </Alert>
            </div>
          )}
          {/* Sept colonnes sur grand écran seulement : sur tablette, l'horaire tenait sur trois lignes et le poste débordait. */}
          <ul className="space-y-1.5 xl:grid xl:grid-cols-7 xl:gap-2 xl:space-y-0" data-my-planning>
            {w.days.map((d, i) => {
              const shifts = w.shifts.filter((x) => x.date === d);
              const abs = w.absences.filter((a) => a.date === d);
              const isToday = d === today;
              const off = !shifts.length && !abs.length;
              // v0.679 (« sans scroller ») : un jour sans shift tient sur une ligne fine, la semaine entière tient à l'écran.
              const slim = !shifts.length && !w.notes[d];
              return (
                <li
                  key={d}
                  className={cn(
                    "flex items-center gap-3 rounded-xl border bg-surface px-3 shadow-xs xl:min-h-52 xl:flex-col xl:items-stretch xl:gap-2 xl:px-2.5 xl:py-3",
                    slim ? "py-1.5" : "py-2",
                    isToday ? "border-accent ring-1 ring-accent/30" : "border-border",
                  )}
                  aria-current={isToday ? "date" : undefined}
                >
                  <div
                    className={cn(
                      "w-10 shrink-0 text-center xl:w-auto xl:text-left",
                      slim && "flex items-baseline justify-center gap-1 xl:block",
                    )}
                  >
                    <p
                      className={cn(
                        "text-[0.6875rem] font-semibold uppercase leading-tight tracking-[0.08em]",
                        isToday ? "text-accent" : "text-muted",
                      )}
                    >
                      {DAY_LABELS[i]!.slice(0, 3)}
                    </p>
                    <p
                      className={cn(
                        "num font-bold leading-tight tracking-[-0.02em] text-fg xl:text-xl",
                        slim ? "text-sm" : "text-lg",
                      )}
                    >
                      {d.slice(8, 10)}
                    </p>
                    {changed.has(d) && (
                      <Badge tone="warning" className="mt-0.5 px-1.5">
                        Modifié
                      </Badge>
                    )}
                  </div>
                  <div className="min-w-0 flex-1 space-y-0.5 xl:space-y-1 xl:self-stretch">
                    {w.holidays[d] && (
                      <p className="text-xs font-medium text-accent" data-holiday>
                        Férié : {w.holidays[d]}
                      </p>
                    )}
                    {w.notes[d] && (
                      <p className="rounded-lg bg-warning/10 px-2.5 py-1.5 text-xs text-fg">
                        <Pin aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" /> {w.notes[d]}
                      </p>
                    )}
                    {abs.map((a) => (
                      <p
                        key={a.kind + a.part}
                        className={cn(
                          "font-medium xl:break-words xl:text-xs xl:hyphens-auto",
                          slim ? "text-sm text-muted" : "text-sm text-fg",
                        )}
                      >
                        {absenceLabel(a.kind)}
                        {PART[a.part]}
                      </p>
                    ))}
                    {shifts.map((x) => (
                      <div key={x.id}>
                        {/* v0.679 : horaire, poste et durée sur une ligne (2 shifts par jour tiennent sans défiler). */}
                        <p className="flex flex-wrap items-center gap-x-2 gap-y-0.5 leading-snug">
                          <span className="num text-body font-bold text-fg xl:text-sm">
                            {x.startTime} – {x.endTime}
                          </span>
                          {x.tag && (
                            <Badge tone="accent" className="py-0">
                              {x.tag}
                            </Badge>
                          )}
                          <span className="text-xs text-muted">
                            {x.team} · {fmtHours(x.minutes)}
                            {x.breakMinutes ? ` · pause ${x.breakMinutes} min` : ""}
                          </span>
                        </p>
                        {x.place && (
                          <p className="text-xs font-medium text-accent" data-loan>
                            En prêt : {x.place}
                          </p>
                        )}
                        {x.note && <p className="text-xs text-muted">{x.note}</p>}
                        {x.validated && (
                          // Une absence n'est pas une bonne nouvelle : ni coche ni vert (tour 60).
                          <p
                            className={cn(
                              "mt-0.5 flex items-center gap-1 text-xs",
                              x.noShow ? "text-danger" : "text-success",
                            )}
                          >
                            {x.noShow ? (
                              <X className="h-3.5 w-3.5" aria-hidden />
                            ) : (
                              <CheckCircle2 className="h-3.5 w-3.5" aria-hidden />
                            )}
                            {x.noShow
                              ? "Absence constatée"
                              : `Validé${x.actualStart ? ` : ${x.actualStart} – ${x.actualEnd}` : ""}`}
                          </p>
                        )}
                      </div>
                    ))}
                    {off && (
                      <p className="text-sm text-muted">{w.ownPublished ? "Pas de shift" : "Pas encore publié"}</p>
                    )}
                  </div>
                </li>
              );
            })}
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
          {/* v0.632 (audit RH, lot 3) : la semaine en cours et les 4 suivantes dans l'agenda du téléphone, rappel 1 h avant. */}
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
        </>
      )}
    </>
  );
}
