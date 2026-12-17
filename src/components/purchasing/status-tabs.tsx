import { FilterChips, type FilterChip } from "@/components/ui/filter-chips";

/** Filtres d'état avec leur nombre (Toutes 12 · Brouillons 1 · À recevoir 4…) : pastilles communes (UX-06, lot 2b). */
export function StatusTabs({ items, active, label }: { items: FilterChip[]; active: string; label: string }) {
  return (
    <span className="contents" data-status-tabs>
      <FilterChips items={items} active={active} label={label} />
    </span>
  );
}
