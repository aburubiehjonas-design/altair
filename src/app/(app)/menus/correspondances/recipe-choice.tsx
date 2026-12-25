"use client";
/**
 * Choix de la fiche d'un produit vendu (audit 360°, chantier 10, tour 23). Chaque ligne du tableau écrivait toutes les fiches :
 * 60 lignes × 250 fiches = 15 000 choix dans la page. Ils s'écrivent maintenant quand la ligne arrive à l'écran, ou dès que
 * la liste est touchée ; la fiche déjà associée est toujours écrite.
 */
import { useRef } from "react";
import { KeptSelect } from "@/components/ui/kept-select";
import { useSeen } from "@/components/ui/use-seen";

export interface RecipeOption {
  id: string;
  name: string;
}

/** En dessous, toutes les fiches tout de suite : la liste ne pèse rien. */
const LONG = 15;

export function RecipeChoice({
  id,
  label,
  current,
  recipes,
  className,
}: {
  id: string;
  label: string;
  current: string | null;
  recipes: readonly RecipeOption[];
  className: string;
}) {
  const select = useRef<HTMLSelectElement>(null);
  const ready = useSeen(select, recipes.length < LONG);
  // Fiche archivée depuis : elle n'est plus au choix. Sans ce repli, le navigateur montrait la première fiche de la liste.
  const known = recipes.some((r) => r.id === current) ? current! : "";
  return (
    <KeptSelect
      ref={select}
      id={id}
      name="recipeId"
      defaultValue={known}
      required
      aria-label={`Fiche pour ${label}`}
      className={className}
    >
      <option value="" disabled>
        Choisir une fiche…
      </option>
      {(ready ? recipes : recipes.filter((r) => r.id === known)).map((r) => (
        <option key={r.id} value={r.id}>
          {r.name}
        </option>
      ))}
    </KeptSelect>
  );
}
