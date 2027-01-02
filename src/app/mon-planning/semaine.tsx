/** Mon planning : changer de semaine, et un jour de la semaine. */
import Link from "next/link";
import { CheckCircle2, ChevronLeft, ChevronRight, Pin, X } from "lucide-react";
import type { myPlanningWeek } from "@/lib/services/team/employee-mon-planning";
import { clockChangeNote } from "@/lib/team/heures-murales";
import { spokenDay, spokenHours, spokenLength } from "@/lib/team/dit-a-voix-haute";
import { Glisser } from "@/components/team/my-space/glisser";
import { DAY_LABELS, absenceLabel, addDays, fmtHours, shortDate } from "@/lib/team/planning";
import { Badge } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";

const PART: Record<string, string> = { matin: " (matin)", apres_midi: " (après-midi)", journee: "" };
const navBtn =
  "grid h-11 w-11 shrink-0 place-items-center rounded-xl border border-border bg-surface text-fg shadow-xs hover:border-border-strong hover:bg-surface-2";

type Semaine = Awaited<ReturnType<typeof myPlanningWeek>>;

/** Semaine précédente, suivante, et retour à celle-ci. */
export function ChoixSemaine({ monday, thisWeek, today }: { monday: string; thisWeek: boolean; today: string }) {
  const end = addDays(monday, 6);
  // Autour du Nouvel An, « du 04/01 au 10/01 » se lisait pour l'an passé comme pour l'an prochain (tour 191).
  const year = end.slice(0, 4) === today.slice(0, 4) ? "" : `/${end.slice(0, 4)}`;
  return (
    <div className="@container mb-3">
      <Glisser before="Semaine précédente" after="Semaine suivante" />
      <div className="flex items-center gap-2 @max-[15rem]:flex-wrap @max-[15rem]:justify-between">
        <Link href={`/mon-planning?date=${addDays(monday, -7)}`} className={navBtn} aria-label="Semaine précédente">
          <ChevronLeft className="h-4 w-4" />
        </Link>
        <div className="min-w-0 flex-1 text-center @max-[15rem]:-order-1 @max-[15rem]:basis-full">
          <p className="text-sm font-semibold text-fg">
            Semaine du {shortDate(monday)} au {shortDate(end)}
            {year}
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
  );
}

/** Un jour : ses shifts, ses absences, le férié et la note du responsable. */
export function Jour({
  w,
  d,
  i,
  today,
  changed,
  avant,
  ended,
}: {
  w: Semaine;
  d: string;
  /** Rang dans la semaine, lundi = 0. */ i: number;
  today: string;
  /** Jours modifiés après publication. */ changed: Set<string>;
  /** Jour modifié : ce qu'il avait lu avant, vide = rien de prévu. */ avant?: string;
  /** Dernier jour du contrat, quand ce jour tombe après lui. */ ended?: string | null;
}) {
  const shifts = w.shifts.filter((x) => x.date === d);
  const abs = w.absences.filter((a) => a.date === d);
  const isToday = d === today;
  const off = !shifts.length && !abs.length;
  // v0.679 (« sans scroller ») : un jour sans shift tient sur une ligne fine, la semaine entière tient à l'écran.
  const slim = !shifts.length && !w.notes[d] && !changed.has(d);
  return (
    <li
      className={cn(
        "flex items-center gap-3 rounded-xl border bg-surface px-3 shadow-xs min-[1100px]:min-h-52 min-[1100px]:flex-col min-[1100px]:items-stretch min-[1100px]:gap-2 min-[1100px]:px-2.5 min-[1100px]:py-3",
        slim ? "py-1.5" : "py-2",
        isToday ? "border-accent ring-1 ring-accent/30" : "border-border",
      )}
      aria-current={isToday ? "date" : undefined}
    >
      {/* Un titre par jour : le lecteur d'écran passe de jour en jour, avec la date entière. */}
      <h2 className="sr-only">{spokenDay(d, { today: isToday, changed: changed.has(d) })}</h2>
      <div
        aria-hidden
        className={cn(
          "shrink-0 text-center min-[1100px]:w-auto min-[1100px]:text-left",
          // « Modifié » est plus large que le jour : il recouvrait le début du poste sur téléphone (tour 139).
          changed.size ? "w-16" : "w-10",
          slim && "flex items-baseline justify-center gap-1 min-[1100px]:block",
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
            "num font-bold leading-tight tracking-[-0.02em] text-fg min-[1100px]:text-xl",
            slim ? "text-sm" : "text-lg",
          )}
        >
          {d.slice(8, 10)}
        </p>
        {changed.has(d) && (
          // Traduit, le mot est plus long (« Modificado ») : il passe à la ligne au lieu de couvrir la note (tour 224).
          <Badge tone="warning" className="mt-0.5 max-w-full whitespace-normal! px-1.5 [overflow-wrap:anywhere]">
            Modifié
          </Badge>
        )}
      </div>
      <div className="min-w-0 flex-1 space-y-0.5 min-[1100px]:space-y-1 min-[1100px]:self-stretch">
        {w.holidays[d] && (
          <p className="text-xs font-medium text-accent" data-holiday>
            Férié : {w.holidays[d]}
            {d.slice(5) === "05-01" && shifts.length > 0 && ", payé double"}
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
              "font-medium min-[1100px]:break-words min-[1100px]:text-xs min-[1100px]:hyphens-auto",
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
              <span className="sr-only">
                {spokenHours(x.startTime, x.endTime)}, {spokenLength(x.minutes)}
              </span>
              <span aria-hidden className="num text-body font-bold text-fg min-[1100px]:text-sm">
                {x.startTime} – {x.endTime}
              </span>
              {x.tag && (
                <Badge tone="accent" className="py-0">
                  {x.tag}
                </Badge>
              )}
              <span className="text-xs text-muted">
                {x.team}
                <span aria-hidden> · {fmtHours(x.minutes)}</span>
                {x.breakMinutes ? ` · pause ${x.breakMinutes} min` : ""}
              </span>
            </p>
            {x.place && (
              <p className="text-xs font-medium text-accent" data-loan={x.loan || undefined}>
                {x.loan ? `En prêt : ${x.place}` : x.place}
              </p>
            )}
            {x.note && <p className="text-xs text-muted">{x.note}</p>}
            {!x.validated && clockChangeNote(d, x.startTime, x.endTime) && (
              <p className="text-xs font-medium text-accent" data-heure-change>
                {clockChangeNote(d, x.startTime, x.endTime)}
              </p>
            )}
            {x.validated && (
              // Une absence n'est pas une bonne nouvelle : ni coche ni vert (tour 60).
              <p className={cn("mt-0.5 flex items-center gap-1 text-xs", x.noShow ? "text-danger" : "text-success")}>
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
        {off && <p className="text-sm text-muted">{w.ownPublished ? "Pas de shift" : "Pas encore publié"}</p>}
        {changed.has(d) && avant !== undefined && (
          <p className="text-xs text-muted" data-avant>
            {`Avant : ${avant || "rien de prévu"}`}
          </p>
        )}
        {/* Shift posé avant que la fin soit saisie : il reste au planning tant que le responsable ne l'a pas confié (tour 186). */}
        {ended && shifts.some((x) => !x.validated) && (
          <p className="text-xs font-medium text-warning" data-apres-contrat>
            Après la fin de votre contrat ({ended.slice(8, 10)}/{ended.slice(5, 7)}) : voyez avec votre responsable.
          </p>
        )}
      </div>
    </li>
  );
}
