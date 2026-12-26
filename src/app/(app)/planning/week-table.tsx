import { Hint } from "@/components/ui/hint";
import Link from "next/link";
import { DAY_LABELS, fmtHours, isoWeekNumber, shortDate } from "@/lib/team/planning";
import { cn } from "@/components/ui/cn";
import { Ensuite } from "@/components/ui/ensuite";
import { DayNoteForm } from "./editors";
import { DAY3 } from "./format";
import { DayMarks } from "./day-marks";
import type { PlanningView } from "./view-data";
import { TeamRows } from "./team-rows";

/** Salariés dessinés avec le haut de la page : de quoi remplir un écran d'ordinateur. */
const FIRST_ROWS = 9;
/** Au téléphone, l'écran en montre un ou deux. */
const FIRST_ROWS_PHONE = 2;
const peopleBefore = ({ shownTeams, w }: PlanningView, i: number) =>
  w.rows.filter((r) => shownTeams.slice(0, i).includes(r.employee.team)).length;

/** Vue Semaine : la grille des 7 jours. */
export function WeekTable({ v }: { v: PlanningView }) {
  const { zone, department, Events, today, monday, Groups, Weather, w, canManage, shownTeams, base, c, dayMinutes } = v;
  // Les équipes qui remplissent l'écran d'abord, les suivantes juste après.
  const cut = shownTeams.findIndex((_, i) => peopleBefore(v, i) >= FIRST_ROWS);
  const first = cut < 0 ? shownTeams : shownTeams.slice(0, cut),
    later = cut < 0 ? [] : shownTeams.slice(cut);
  const cutPhone = first.findIndex((_, i) => peopleBefore(v, i) >= FIRST_ROWS_PHONE);
  const top = cutPhone < 0 ? first : first.slice(0, cutPhone),
    underPhone = cutPhone < 0 ? [] : first.slice(cutPhone);
  return (
    <>
      <div
        className="relative overflow-x-auto rounded-tile border border-border bg-surface"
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
                <th key={d} className="border-l border-border/60 px-2 py-2 text-center font-medium text-muted">
                  <Link
                    href={`${base}&semaine=${monday}&vue=jour&jour=${d}`}
                    aria-current={d === today ? "date" : undefined}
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
                  <div className="mt-1 flex justify-center empty:hidden">
                    <Events date={d} />
                  </div>
                  <DayMarks date={d} first={i === 0} zone={zone} department={department} />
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
                  <td key={d} className={cn("pl-cell py-1", w.notes[d] && "bg-wait-soft")}>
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
            {top.map((team) => (
              <TeamRows v={v} key={team} team={team} />
            ))}
            {underPhone.length > 0 && (
              <Ensuite lignes telephone>
                {underPhone.map((team) => (
                  <TeamRows v={v} key={team} team={team} />
                ))}
              </Ensuite>
            )}
            {later.length > 0 && (
              <Ensuite lignes>
                {later.map((team) => (
                  <TeamRows v={v} key={team} team={team} />
                ))}
              </Ensuite>
            )}
          </tbody>
        </table>
      </div>
    </>
  );
}
