/** Écarts de stock : les deux inventaires à comparer. */
import { validatedInventories } from "@/lib/services/purchasing/theoretical-stock";
import { Select, buttonClass } from "@/components/ui/primitives";
import { loadScope } from "../../scope-data";
import { day } from "./ecarts-commun";

export function ChoixDesInventaires({
  scope,
  est,
  invs,
  openingId,
  closingId,
}: {
  scope: Awaited<ReturnType<typeof loadScope>>;
  est: string;
  invs: Awaited<ReturnType<typeof validatedInventories>>;
  openingId: string | undefined;
  closingId: string | undefined;
}) {
  return (
    <form
      method="get"
      className="mb-6 flex flex-wrap items-end gap-2 max-sm:grid max-sm:grid-cols-2"
      aria-label="Choisir les inventaires"
    >
      {scope.establishments.length > 1 ? (
        <div className="max-sm:col-span-2">
          <label htmlFor="g-e" className="mb-1.5 block text-meta font-medium text-fg">
            Établissement
          </label>
          <Select id="g-e" name="e" defaultValue={est} className="h-9 text-meta">
            {scope.establishments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        </div>
      ) : (
        <input type="hidden" name="e" value={est} />
      )}
      <div>
        <label htmlFor="g-a" className="mb-1.5 block text-meta font-medium text-fg">
          Inventaire initial
        </label>
        <Select id="g-a" name="debut" defaultValue={openingId} className="h-9 text-meta">
          {invs.map((i) => (
            <option key={i.id} value={i.id}>
              {day(i.countDate)}
              {i.label ? ` · ${i.label}` : ""}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <label htmlFor="g-b" className="mb-1.5 block text-meta font-medium text-fg">
          Inventaire final
        </label>
        <Select id="g-b" name="fin" defaultValue={closingId} className="h-9 text-meta">
          {invs.map((i) => (
            <option key={i.id} value={i.id}>
              {day(i.countDate)}
              {i.label ? ` · ${i.label}` : ""}
            </option>
          ))}
        </Select>
      </div>
      <button className={buttonClass("secondary", "sm") + " h-9"}>Comparer</button>
    </form>
  );
}
