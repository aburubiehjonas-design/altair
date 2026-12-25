const DAYS = ["Lun", "Mar", "Mer", "Jeu", "Ven", "Sam", "Dim"];
const LONG = ["lundi", "mardi", "mercredi", "jeudi", "vendredi", "samedi", "dimanche"];

/** Jours de publication (1 = lundi) : sept cases côte à côte, réglage commun à Instagram, Facebook et Xiaohongshu. */
export function DaysField({ days, disabled }: { days: readonly number[]; disabled?: boolean }) {
  return (
    <fieldset className="max-sm:w-full">
      <legend className="mb-1 text-sm font-medium">Jours</legend>
      <div className="grid grid-cols-7 gap-1 sm:flex sm:gap-1.5">
        {DAYS.map((d, i) => (
          <label
            key={d}
            className="relative inline-flex h-11 cursor-pointer items-center justify-center rounded-btn border border-border bg-surface text-sm sm:min-w-11 sm:px-2 font-semibold has-checked:border-accent has-checked:bg-accent-soft has-checked:text-accent has-focus-visible:outline-2 has-focus-visible:outline-accent has-disabled:cursor-default"
          >
            <input
              type="checkbox"
              name="weekdays"
              value={i + 1}
              aria-label={LONG[i]}
              defaultChecked={days.includes(i + 1)}
              disabled={disabled}
              className="absolute inset-0 cursor-pointer opacity-0"
            />
            <span aria-hidden>{d}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
