import { chooseHaccpPersonAction } from "./actions";
import { cn } from "@/components/ui/cn";

/**
 * « Qui enregistre ? » (audit 60 métiers A-08) : bandeau des prénoms sous l'en-tête de la tablette HACCP. Un appui suffit,
 * sans code ; la personne signe les relevés 30 minutes (prolongées à chaque page). Les personnes prévues aujourd'hui d'abord.
 */
export function HaccpWhoBar({
  people,
  current,
  back,
}: {
  people: { id: string; name: string; today: boolean }[];
  current: string | null;
  back: string;
}) {
  if (!people.length) return null;
  const chip = "inline-flex min-h-11 shrink-0 items-center rounded-full border px-4 text-sm font-semibold";
  return (
    <nav
      aria-label="Qui enregistre ?"
      className="sticky top-[calc(4rem+env(safe-area-inset-top))] z-10 border-b border-border bg-surface/95 px-4 py-2 backdrop-blur lg:px-8"
      data-haccp-who
    >
      <div className="flex items-center gap-2 overflow-x-auto">
        <span className="shrink-0 text-sm font-semibold text-muted">
          {current ? "Enregistré par" : "Qui enregistre ?"}
        </span>
        {people.map((p) => (
          <form key={p.id} action={chooseHaccpPersonAction}>
            <input type="hidden" name="employeeId" value={p.id} />
            <input type="hidden" name="back" value={back} />
            <button
              type="submit"
              aria-pressed={current === p.id}
              className={cn(
                chip,
                current === p.id
                  ? "border-accent bg-accent text-white"
                  : p.today
                    ? "border-border-strong bg-surface text-fg"
                    : "border-border bg-surface-2 text-muted",
              )}
            >
              {p.name}
            </button>
          </form>
        ))}
        {current && (
          <form action={chooseHaccpPersonAction}>
            <input type="hidden" name="employeeId" value="" />
            <input type="hidden" name="back" value={back} />
            <button type="submit" className={cn(chip, "border-border text-muted")}>
              Personne
            </button>
          </form>
        )}
      </div>
    </nav>
  );
}
