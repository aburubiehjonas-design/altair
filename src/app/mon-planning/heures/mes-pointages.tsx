/** « Mes heures » : les pointages du mois, jour par jour, avec ce que le responsable a ajouté ou retiré (tour 101). */
import type { MyClockDay } from "@/lib/services/team/my-clock-days";
import { FoldedList } from "@/components/team/my-space/folded-list";
import { fmtHours } from "@/lib/team/planning";
import { dateFr } from "@/lib/format/premier-du-mois";
import { pluriel } from "@/lib/format/pluriel";

const dayName = (iso: string) =>
  dateFr({ weekday: "short", day: "numeric", month: "short", timeZone: "UTC" }).format(new Date(`${iso}T12:00:00Z`));
const hour = (t: string) => t.replace(":", "h");

/** Ce que le salarié doit savoir de cette journée, en phrases. */
export function punchNotes(d: MyClockDay): string[] {
  const breaks = d.sessions.reduce((n, x) => n + x.breakMinutes, 0);
  return [
    ...(breaks ? [`Pause : ${fmtHours(breaks)}`] : []),
    ...(d.running ? ["En cours"] : []),
    ...d.issues,
    ...(d.waiting
      ? [`${pluriel(d.waiting, "pointage fait", "pointages faits")} sans réseau, à valider par votre responsable`]
      : []),
    ...(d.added ? [`${pluriel(d.added, "pointage saisi", "pointages saisis")} par votre responsable`] : []),
    ...(d.removed ? [`${pluriel(d.removed, "pointage retiré", "pointages retirés")} par votre responsable`] : []),
  ];
}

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
                  {d.minutes === null ? "" : fmtHours(d.minutes)}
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
            </li>
          );
        })}
      </FoldedList>
      <p className="mt-2 text-xs text-muted">Une heure est fausse ou manque ? Dites-le à votre responsable.</p>
    </section>
  );
}
