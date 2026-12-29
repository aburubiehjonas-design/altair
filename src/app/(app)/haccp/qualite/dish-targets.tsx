"use client";
/**
 * Cibles par plat (audit 360°, chantier 10, tour 23) : le formulaire d'un plat n'est préparé qu'à l'ouverture de son volet.
 * Avec 250 plats, la page envoyait 250 formulaires fermés (1,3 Mo).
 */
import { ActionForm } from "@/components/ui/action-form";
import { LazyDetails } from "@/components/ui/lazy-details";
import { Input, Label } from "@/components/ui/primitives";
import { DEFAULT_TOLERANCE_PCT } from "@/lib/quality/dish";
import { setDishTargetAction } from "./actions";

const small =
  "inline-flex h-8 items-center rounded-btn border border-border bg-surface px-3 text-xs font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2";

export interface DishTarget {
  id: string;
  name: string;
  portionWeightG: number | null;
  tolerancePct: number | null;
  platingStandard: string | null;
}

export function DishTargets({ dishes }: { dishes: readonly DishTarget[] }) {
  return (
    <ul className="divide-y divide-border text-sm">
      {dishes.map((d) => (
        <li key={d.id} className="py-2">
          <LazyDetails
            summaryClassName="flex cursor-pointer flex-wrap justify-between gap-2"
            summary={
              <>
                <span className="font-medium">{d.name}</span>
                <span className="text-xs text-muted">
                  {d.portionWeightG
                    ? `${d.portionWeightG} g ± ${d.tolerancePct ?? DEFAULT_TOLERANCE_PCT} %`
                    : "Pas de poids cible"}
                </span>
              </>
            }
          >
            {() => (
              <ActionForm
                action={setDishTargetAction}
                hidden={{ recipeId: d.id }}
                submit="Enregistrer"
                lus={{
                  portionWeightG: String(d.portionWeightG ?? ""),
                  tolerancePct: String(d.tolerancePct ?? ""),
                  platingStandard: d.platingStandard ?? "",
                }}
                buttonClass={small}
                className="mt-2 space-y-2"
              >
                <div className="grid grid-cols-2 gap-2">
                  <div>
                    <Label htmlFor={`t-w-${d.id}`}>Poids (g)</Label>
                    <Input
                      id={`t-w-${d.id}`}
                      name="portionWeightG"
                      type="number"
                      min={1}
                      max={20000}
                      defaultValue={d.portionWeightG ?? ""}
                    />
                  </div>
                  <div>
                    <Label htmlFor={`t-t-${d.id}`}>Tolérance (%)</Label>
                    <Input
                      id={`t-t-${d.id}`}
                      name="tolerancePct"
                      type="number"
                      min={1}
                      max={50}
                      placeholder={String(DEFAULT_TOLERANCE_PCT)}
                      defaultValue={d.tolerancePct ?? ""}
                    />
                  </div>
                </div>
                <div>
                  <Label htmlFor={`t-p-${d.id}`}>Dressage attendu</Label>
                  <Input
                    id={`t-p-${d.id}`}
                    name="platingStandard"
                    maxLength={500}
                    defaultValue={d.platingStandard ?? ""}
                    placeholder="Ex. assiette creuse, viande à gauche, sauce à part"
                  />
                </div>
              </ActionForm>
            )}
          </LazyDetails>
        </li>
      ))}
    </ul>
  );
}
