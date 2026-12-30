import { bornesFrise } from "@/lib/team/frise";
import { span, staffByHour } from "@/lib/team/planning";
import { presenceTexte } from "@/lib/team/presence-texte";
import { cn } from "@/components/ui/cn";
import { pluriel } from "@/lib/format/pluriel";
import type { PlanningView } from "./view-data";

/** Téléphone (RH-005) : la journée en cartes, une ligne par personne, boutons de 44 px ; toucher un horaire l'ouvre. */
/**
 * Audit RH R-21 : présents heure par heure sur la journée (équipes affichées), pour voir d'un coup d'œil un creux ou un
 * trop-plein. Plus la case est foncée, plus il y a de monde ; « + N » = shifts encore à pourvoir.
 */
export function StaffStrip({ v, compact = false }: { v: PlanningView; compact?: boolean }) {
  const { jour, shownTeams, allShifts } = v;
  const shown = new Set(shownTeams);
  const dayShifts = allShifts.filter((x) => x.date === jour);
  // Mêmes heures que la frise dessous, élargies pour un shift qui commence avant 6 h (C11-188).
  const { from, to } = bornesFrise(dayShifts.map(span));
  const slots = staffByHour(
    dayShifts.filter((x) => shown.has(x.team)),
    from / 60,
    to / 60,
  );
  const used = slots.filter((x) => x.count || x.open);
  if (!used.length) return null;
  const max = Math.max(...slots.map((x) => x.count), 1);
  const first = compact ? slots.indexOf(used[0]!) : 0,
    last = compact ? slots.indexOf(used[used.length - 1]!) : slots.length - 1;
  const view = slots.slice(first, last + 1);
  const tone = (n: number) =>
    !n
      ? "bg-surface-2 text-muted"
      : n / max > 0.75
        ? "bg-navy-2 text-white"
        : n / max > 0.4
          ? "bg-navy-3 text-white"
          : "bg-navy-soft text-navy-2";
  const title = (x: (typeof slots)[number]) =>
    `${x.hour % 24}h-${(x.hour + 1) % 24}h : ${pluriel(x.count, "présent")}${
      Object.keys(x.teams).length
        ? ` (${Object.entries(x.teams)
            .map(([t, n]) => `${t} ${n}`)
            .join(", ")})`
        : ""
    }${x.open ? `, ${x.open} à pourvoir` : ""}`;
  const cells = (
    <div aria-hidden className="grid gap-px" style={{ gridTemplateColumns: `repeat(${view.length}, minmax(0, 1fr))` }}>
      {view.map((x) => (
        <div
          key={x.hour}
          title={title(x)}
          data-staff-hour={x.hour}
          data-staff-count={x.count}
          className={cn(
            "num flex min-h-8 flex-col items-center justify-center rounded-sm text-xs font-semibold leading-none",
            tone(x.count),
          )}
        >
          <span>{x.count}</span>
          {x.open > 0 && <span className="mt-0.5 text-xs font-medium opacity-80">+{x.open}</span>}
        </div>
      ))}
    </div>
  );
  if (compact)
    return (
      <section className="mb-4" data-staff-strip aria-label="Présents par heure">
        <p className="mb-1 text-meta font-semibold text-muted">Présents par heure</p>
        <p className="sr-only">{presenceTexte(view)}</p>
        {cells}
        <div aria-hidden className="num mt-0.5 flex justify-between text-xs text-muted">
          <span>{view[0]!.hour % 24}h</span>
          <span>{(view[view.length - 1]!.hour + 1) % 24}h</span>
        </div>
      </section>
    );
  return (
    <div
      className="mb-5 grid grid-cols-[9rem_1fr] max-sm:grid-cols-[5.5rem_1fr] items-center gap-2 text-xs"
      data-staff-strip
    >
      <span className="font-semibold text-fg">
        Présents par heure<span className="sr-only"> : {presenceTexte(view)}</span>
      </span>
      {cells}
    </div>
  );
}
