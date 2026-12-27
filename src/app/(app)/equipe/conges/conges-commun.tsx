/** Compteurs de congés : filtres, dates et nombres de jours (voir `page.tsx`). */
import { leaveCounters, type ContractFilter } from "@/lib/services/team/leave";
import { fmtDays, isNegative } from "@/lib/team/leave";
import { cn } from "@/components/ui/cn";

export type Compteurs = Awaited<ReturnType<typeof leaveCounters>>;
export const fr = (d: string) => d.split("-").reverse().join("/");
export const FILTERS: { code: ContractFilter; label: string }[] = [
  { code: "en_cours", label: "Contrats en cours" },
  { code: "sortis", label: "Contrats terminés" },
  { code: "tous", label: "Tous les contrats" },
];

/** Rien de l'année précédente : trois cases à zéro de moins sur la carte du téléphone. */
export const noPrev = (cp: { acquiredPrev: string; takenPrev: string; balancePrev: string }) =>
  [cp.acquiredPrev, cp.takenPrev, cp.balancePrev].every((v) => Number(v) === 0);

export function Days({ v, strong }: { v: string; strong?: boolean }) {
  return (
    <span
      className={cn(
        "tabular-nums whitespace-nowrap",
        isNegative(v) && "font-semibold text-danger",
        strong && "font-semibold",
      )}
      data-negative={isNegative(v) ? "" : undefined}
    >
      {fmtDays(v)}
    </span>
  );
}
