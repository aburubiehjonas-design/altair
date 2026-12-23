/**
 * Événements à proximité d'un jour au planning (v0.764, « Que faire à Paris ? ») : « 3 à côté ». Rien pour un jour sans
 * événement. Le détail s'ouvre au toucher dans une fenêtre au premier plan (popover : jamais coupée par le défilement
 * de la grille), avec le lien vers la fiche de la Ville de Paris.
 */
import { pluriel } from "@/lib/format/pluriel";
import { Ticket } from "lucide-react";
import { cn } from "@/components/ui/cn";
import type { DayEvents } from "@/lib/services/steering/public-data";
import { PARIS_EVENTS_CREDIT } from "@/lib/public-data/paris-events";

export function DayEventsBadge({
  ev,
  date,
  className,
}: {
  ev: DayEvents | undefined;
  date: string;
  className?: string;
}) {
  if (!ev?.count) return null;
  const id = `evenements-${date}`;
  return (
    <span className={cn("inline-block text-left", className)} data-day-events={date}>
      <button
        type="button"
        popoverTarget={id}
        className="num inline-flex min-h-6 cursor-pointer items-center gap-1 rounded-md bg-accent/10 px-1.5 py-0.5 text-xs font-semibold leading-none text-accent"
        title="Événements à moins de 1 km (Que faire à Paris ?)"
      >
        <Ticket className="h-3.5 w-3.5 shrink-0" aria-hidden />
        <span>{ev.count} à côté</span>
        <span className="sr-only"> événement{ev.count > 1 ? "s" : ""} à moins de 1 km, voir la liste</span>
      </button>
      <div
        id={id}
        popover="auto"
        aria-label={`Événements à moins de 1 km le ${date.split("-").reverse().join("/")}`}
        className="m-auto w-[min(20rem,calc(100vw-2rem))] rounded-lg border border-border bg-surface p-3 text-left text-sm font-normal shadow-lg backdrop:bg-black/20"
      >
        <p className="mb-2 font-semibold text-fg">À moins de 1 km, le {date.split("-").reverse().join("/")}</p>
        <ul className="space-y-1.5">
          {ev.items.map((e, i) => (
            <li key={i}>
              {e.url ? (
                <a href={e.url} target="_blank" rel="noopener noreferrer" className="font-medium text-fg underline">
                  {e.title}
                </a>
              ) : (
                <span className="font-medium text-fg">{e.title}</span>
              )}
              <span className="block text-muted">
                {[
                  e.venue,
                  `${e.distanceM < 100 ? "< 100" : Math.round(e.distanceM / 50) * 50} m`,
                  e.tags?.split(";")[0],
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </span>
            </li>
          ))}
        </ul>
        {ev.count > ev.items.length && (
          <p className="mt-1 text-muted">et {pluriel(ev.count - ev.items.length, "autre")}</p>
        )}
        <p className="mt-1.5 border-t border-border/60 pt-1 text-meta text-muted">Source : {PARIS_EVENTS_CREDIT}</p>
        <button
          type="button"
          popoverTarget={id}
          popoverTargetAction="hide"
          className="mt-2 w-full rounded-lg border border-border py-2 text-sm font-medium"
        >
          Fermer
        </button>
      </div>
    </span>
  );
}
