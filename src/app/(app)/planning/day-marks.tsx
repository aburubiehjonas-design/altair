import { addDays } from "@/lib/team/planning";
import { notableDatesOn, publicHolidayOn, schoolHolidayOn, schoolZoneOf } from "@/lib/forecast/calendar";

/** Jour férié, vacances scolaires (zone de l'établissement) et dates importantes, sous le jour de la grille. */
export function DayMarks({
  date,
  first,
  zone,
  department,
}: {
  date: string;
  first: boolean;
  zone: ReturnType<typeof schoolZoneOf>;
  department?: string | null;
}) {
  const ferie = publicHolidayOn(date, department),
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
}
