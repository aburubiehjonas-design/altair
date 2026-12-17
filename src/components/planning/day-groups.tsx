/**
 * Couverts de groupe d'un jour au planning (Marketing › Groupes, Club des restaurants) : « 44 groupe midi ».
 * Rien pour un jour sans groupe ; un groupe annulé n'est plus compté. Détail au survol (heure, personnes, agence).
 */
import { UsersRound } from "lucide-react";
import { cn } from "@/components/ui/cn";

export function DayGroupsBadge({
  covers,
  detail,
  date,
  className,
}: {
  covers: { midi: number; soir: number } | undefined;
  detail: string[] | undefined;
  date: string;
  className?: string;
}) {
  if (!covers || (!covers.midi && !covers.soir)) return null;
  const parts = [covers.midi ? `${covers.midi} midi` : null, covers.soir ? `${covers.soir} soir` : null]
    .filter(Boolean)
    .join(" · ");
  return (
    <span
      className={cn(
        "num inline-flex items-center gap-1 rounded-md bg-danger/10 px-1.5 py-0.5 text-xs font-semibold leading-none text-danger",
        className,
      )}
      title={`Groupes : ${(detail ?? []).join(" ; ")}`}
      data-day-groups={date}
    >
      <UsersRound className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span>{parts}</span>
      <span className="sr-only"> personnes en groupe</span>
    </span>
  );
}
