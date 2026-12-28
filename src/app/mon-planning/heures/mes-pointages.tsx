/** « Mes heures » : les pointages du mois, jour par jour, avec ce que le responsable a ajouté ou retiré (tour 101). */
import type { MyClockDay } from "@/lib/services/team/my-clock-days";
import { FoldedList } from "@/components/team/my-space/folded-list";
import { fmtHours } from "@/lib/team/planning";
import { DireHeure } from "./dire-depart";
import { dateFr } from "@/lib/format/premier-du-mois";
import { punchNotes } from "./format";

const dayName = (iso: string) =>
  dateFr({ weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
const hour = (t: string) => t.replace(":", "h");

export function MesPointages({ days }: { days: MyClockDay[] }) {
  if (!days.length) return null;
  return (
    <section className="rounded-2xl border border-border bg-surface px-4 py-4 shadow-xs" data-my-punches>
      <h2 className="mb-1 text-sm font-bold text-fg">Mes pointages</h2>
      <FoldedList>
        {days.map((d) => {
          const notes = punchNotes(d);
          return (
            <li key={`${d.day}${d.place ?? ""}`} className="py-2 text-sm">
              <div className="flex flex-wrap items-baseline justify-between gap-x-3">
                <span className="font-semibold first-letter:uppercase">{dayName(d.day)}</span>
                <span className="num whitespace-nowrap font-semibold">
                  {d.validated ? fmtHours(d.validated.minutes) : d.minutes === null ? "" : fmtHours(d.minutes)}
                </span>
              </div>
              {d.place && <p className="text-xs text-muted">{d.place}</p>}
              {d.sessions.length > 0 && (
                <p className="num text-muted">
                  {d.sessions.map((x, i) => (
                    <span key={i} className="mr-3 inline-block whitespace-nowrap">
                      {hour(x.start)} –{" "}
                      {x.end ? hour(x.end) : d.running && i === d.sessions.length - 1 ? "…" : "?"}{" "}
                    </span>
                  ))}
                </p>
              )}
              {notes.length > 0 && <p className="text-xs text-muted">{notes.join(" · ")}</p>}
              {d.missingOut && <DireHeure d={d} kind="out" told={d.toldOut} />}
              {d.missingBreakEnd && <DireHeure d={d} kind="break_end" told={d.toldBreakEnd} />}
            </li>
          );
        })}
      </FoldedList>
      <p className="mt-2 text-xs text-muted">Une heure est fausse ou manque ? Dites-le à votre responsable.</p>
    </section>
  );
}
