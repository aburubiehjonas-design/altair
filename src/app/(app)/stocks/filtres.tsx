/** Page Stock : la recherche et les filtres. */
import type { productVocabulary } from "@/lib/services/purchasing/products";
import { Input, Select, buttonClass } from "@/components/ui/primitives";
import { STALE_DAYS } from "@/lib/purchasing/stock-filter";

/** Filtres dans l'adresse de la page. */
export function FiltresDuStock({
  establishments,
  est,
  q,
  fam,
  zone,
  view,
  vocab,
}: {
  establishments: { id: string; name: string }[];
  est: string;
  /** Texte cherché, tel que saisi. */ q: string;
  fam: string;
  zone: string;
  view: string;
  vocab: Awaited<ReturnType<typeof productVocabulary>>;
}) {
  return (
    <form
      method="get"
      className={`mb-4 grid grid-cols-2 gap-2 ${establishments.length > 1 ? "lg:grid-cols-[1.1fr_1.3fr_1fr_1fr_1.1fr_auto]" : "lg:grid-cols-[1.3fr_1fr_1fr_1.1fr_auto]"}`}
      aria-label="Filtrer le stock"
    >
      {establishments.length > 1 ? (
        <div className="col-span-2 sm:col-span-1">
          <label htmlFor="s-e" className="mb-1.5 block text-meta font-medium text-fg">
            Établissement
          </label>
          <Select id="s-e" name="e" defaultValue={est} className="h-9 text-meta">
            {establishments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        </div>
      ) : (
        <input type="hidden" name="e" value={est} />
      )}
      <div className="col-span-2 sm:col-span-1">
        <label htmlFor="s-q" className="mb-1.5 block text-meta font-medium text-fg">
          Rechercher
        </label>
        <Input id="s-q" name="q" defaultValue={q} className="h-9 text-meta" placeholder="Nom ou référence" />
      </div>
      <div>
        <label htmlFor="s-f" className="mb-1.5 block text-meta font-medium text-fg">
          Famille
        </label>
        <Select id="s-f" name="famille" defaultValue={fam} className="h-9 text-meta">
          <option value="">Toutes</option>
          {vocab.families.map((f) => (
            <option key={f} value={f}>
              {f}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <label htmlFor="s-z" className="mb-1.5 block text-meta font-medium text-fg">
          Zone
        </label>
        <Select id="s-z" name="zone" defaultValue={zone} className="h-9 text-meta">
          <option value="">Toutes</option>
          {vocab.zones.map((z) => (
            <option key={z} value={z}>
              {z}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <label htmlFor="s-v" className="mb-1.5 block text-meta font-medium text-fg">
          Afficher
        </label>
        <Select id="s-v" name="vue" defaultValue={view} className="h-9 text-meta">
          <option value="tous">Tous les produits</option>
          <option value="alertes">En alerte</option>
          <option value="sans-mouvement">Sans mouvement ({STALE_DAYS} j)</option>
        </Select>
      </div>
      <div className="flex items-end">
        <button className={buttonClass("secondary", "sm") + " h-9 w-full pointer-coarse:h-12"}>Filtrer</button>
      </div>
    </form>
  );
}
