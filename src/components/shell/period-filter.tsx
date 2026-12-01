import { Select, Input, buttonClass } from "@/components/ui/primitives";

/** Filtre GET (établissement + période) partagé par les pages d'analyse. Sans JavaScript requis. */
export function ScopeFilter({ establishments, selected, from, to, allowAll = true, action, hidden }: {
  establishments: { id: string; name: string }[]; selected: string; from: string; to: string; allowAll?: boolean; action: string;
  /** Paramètres conservés quand on change de période (ex. module ou recherche affichés). */
  hidden?: Record<string, string>;
}) {
  return (
    <form method="get" action={action} className="flex flex-wrap items-end gap-2" aria-label="Filtrer la période et l'établissement">
      {hidden && Object.entries(hidden).map(([k, v]) => <input key={k} type="hidden" name={k} value={v} />)}
      <div>
        <label htmlFor="f-e" className="mb-1 block text-[11px] text-muted">Établissement</label>
        <Select id="f-e" name="e" defaultValue={selected} className="h-9 min-w-48 text-[13px]">
          {allowAll && establishments.length > 1 && <option value="all">Tous les établissements (groupe)</option>}
          {establishments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
        </Select>
      </div>
      <div>
        <label htmlFor="f-from" className="mb-1 block text-[11px] text-muted">Du</label>
        <Input id="f-from" type="date" name="from" defaultValue={from} className="h-9 text-[13px]" required />
      </div>
      <div>
        <label htmlFor="f-to" className="mb-1 block text-[11px] text-muted">Au</label>
        <Input id="f-to" type="date" name="to" defaultValue={to} className="h-9 text-[13px]" required />
      </div>
      <button type="submit" className={buttonClass("secondary", "sm") + " h-9"}>Appliquer</button>
    </form>
  );
}
