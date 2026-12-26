/** Préparation de la paie : choix de l'établissement et du mois. */
import { SubmitOnChange } from "@/components/ui/submit-on-change";
import { Input } from "@/components/ui/primitives";

export function ChoixMois({
  establishments,
  estId,
  month,
}: {
  establishments: { id: string; name: string }[];
  estId: string | undefined;
  month: string;
}) {
  return (
    <form method="get" action="/pointeuse/paie" className="flex flex-wrap items-end gap-2">
      {establishments.length > 1 && (
        <div>
          <label htmlFor="p-e" className="mb-1.5 block text-meta font-medium text-fg">
            Établissement
          </label>
          <select
            id="p-e"
            name="e"
            defaultValue={estId}
            className="h-10 rounded-btn border border-border bg-field px-3 pr-8 text-sm text-fg shadow-xs"
          >
            {establishments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </select>
        </div>
      )}
      <div>
        <label htmlFor="p-m" className="mb-1.5 block text-meta font-medium text-fg">
          Mois
        </label>
        <Input id="p-m" name="m" type="month" defaultValue={month} className="h-10 w-auto" />
      </div>
      <SubmitOnChange />
      <button
        data-soc-fallback
        type="submit"
        className="h-10 rounded-btn border border-border px-4 text-sm bg-surface font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
      >
        Afficher
      </button>
    </form>
  );
}
