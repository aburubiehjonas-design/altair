/** Choix du restaurant en haut d'une page du stock ; rien à afficher quand il n'y en a qu'un. */
import { SubmitOnChange } from "@/components/ui/submit-on-change";
import { Select, buttonClass } from "@/components/ui/primitives";

export function ChoixRestaurant({
  id,
  establishments,
  est,
}: {
  /** Identifiant du champ, unique sur la page. */
  id: string;
  establishments: readonly { id: string; name: string }[];
  est: string;
}) {
  if (establishments.length < 2) return null;
  return (
    <form method="get" className="mb-6 flex flex-wrap items-end gap-2">
      <div>
        <label htmlFor={id} className="mb-1.5 block text-meta font-medium text-fg">
          Établissement
        </label>
        <Select id={id} name="e" defaultValue={est} className="h-10 text-sm">
          {establishments.map((e) => (
            <option key={e.id} value={e.id}>
              {e.name}
            </option>
          ))}
        </Select>
      </div>
      <SubmitOnChange />
      <button data-soc-fallback className={buttonClass("secondary", "sm") + " h-10"}>
        Afficher
      </button>
    </form>
  );
}
