"use client";
import { cn } from "@/components/ui/cn";
import { BarreFournisseurs } from "./supplier-select-barre";
import { useChoixFournisseurs, type GroupeFournisseurs } from "./supplier-select-etat";
import { FenetreFamille } from "./supplier-select-famille";
import { GroupeACocher } from "./supplier-select-groupe";
import { FenetreSuppression } from "./supplier-select-suppression";

/**
 * Liste des fournisseurs à cocher (v0.354) : « Sélectionner », cocher un ou plusieurs fournisseurs, « Supprimer ».
 * Une fenêtre montre ce qui sera effacé (prix, numéros client…) et l'historique gardé, avant la suppression définitive.
 * v0.362 : liste rangée par famille (sections repliables) et « Changer de famille » sur les fournisseurs cochés.
 */
export function SupplierSelectList({
  groups,
  canManage,
  families,
}: {
  groups: GroupeFournisseurs[];
  canManage: boolean;
  families: string[];
}) {
  const c = useChoixFournisseurs(groups);
  const { items, selecting, setSelecting, setSelected, done, setDone, all } = c;

  return (
    <>
      {canManage && items.length > 0 && (
        <div className="flex min-h-8 items-center sm:mb-3 justify-end gap-3 text-sm">
          {done && (
            <p role="status" className="mr-auto text-success">
              {done}
            </p>
          )}
          {selecting ? (
            <button
              type="button"
              onClick={() => setSelected(all ? new Set() : new Set(items.map((x) => x.id)))}
              className="text-muted hover:text-fg"
              data-supplier-select-all
            >
              {all ? "Tout décocher" : "Tout cocher"}
            </button>
          ) : (
            <button
              type="button"
              onClick={() => {
                setSelecting(true);
                setDone(null);
              }}
              className="text-muted hover:text-fg"
              data-supplier-select-start
            >
              Sélectionner
            </button>
          )}
        </div>
      )}
      <div className={cn("space-y-3", selecting && "pb-24")} data-supplier-panel>
        {groups.map((g) => (
          <GroupeACocher key={g.family} c={c} g={g} />
        ))}
      </div>

      {selecting && <BarreFournisseurs c={c} />}

      <FenetreFamille c={c} families={families} />

      <FenetreSuppression c={c} />
    </>
  );
}
