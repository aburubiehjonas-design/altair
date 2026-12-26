/** Ventes ↔ fiches : établissement et période. */
import { KeptSelect } from "@/components/ui/kept-select";
import { type Period } from "@/lib/finance";
import { buttonClass } from "@/components/ui/primitives";
import { SubmitOnChange } from "@/components/ui/submit-on-change";

/** Les ventes affichées suivent ce choix. */
export function Filtres({
  establishments,
  selection,
  period,
}: {
  establishments: { id: string; name: string }[];
  selection: string;
  period: Period;
}) {
  return (
    <form
      method="get"
      className="mb-6 flex flex-wrap items-end gap-2 max-sm:grid max-sm:grid-cols-2"
      aria-label="Filtrer les ventes"
    >
      {establishments.length > 1 ? (
        <div className="max-sm:col-span-2">
          <label htmlFor="c-e" className="mb-1.5 block text-meta font-medium text-fg">
            Établissement
          </label>
          <KeptSelect
            id="c-e"
            name="e"
            defaultValue={selection}
            className="h-10 max-sm:w-full rounded-btn border border-border px-3 text-meta text-fg"
          >
            <option value="all">Tous</option>
            {establishments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </KeptSelect>
        </div>
      ) : (
        <input type="hidden" name="e" value={selection} />
      )}
      <div>
        <label htmlFor="c-from" className="mb-1.5 block text-meta font-medium text-fg">
          Du
        </label>
        <input
          id="c-from"
          type="date"
          name="from"
          defaultValue={period.from}
          className="h-10 max-sm:w-full rounded-btn border border-border px-3 text-meta text-fg"
        />
      </div>
      <div>
        <label htmlFor="c-to" className="mb-1.5 block text-meta font-medium text-fg">
          Au
        </label>
        <input
          id="c-to"
          type="date"
          name="to"
          defaultValue={period.to}
          className="h-10 max-sm:w-full rounded-btn border border-border px-3 text-meta text-fg"
        />
      </div>
      <SubmitOnChange />
      <button data-soc-fallback className={buttonClass("secondary", "sm") + " h-9"}>
        Afficher
      </button>
    </form>
  );
}
