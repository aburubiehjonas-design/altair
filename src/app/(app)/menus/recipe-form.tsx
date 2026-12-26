"use client";

import { OpenedSince } from "@/components/ui/opened-since";
import { Label } from "@/components/ui/primitives";
import { type EntreeFiche, useFiche } from "./recipe-form-etat";
import { BrouillonRetrouve, CategorieEtMarge, NomEtPrix, PhotoDuPlat } from "./recipe-form-entete";
import { Ingredients } from "./recipe-form-ingredients";
import { Allergenes, Etapes } from "./recipe-form-suite";
import { PiedDeFiche } from "./recipe-form-pied";

/** Fiche technique complète : ingrédients et préparations, rendement, étapes, allergènes, marge visée. */
export function RecipeForm(entree: EntreeFiche) {
  const f = useFiche(entree);
  const { initial, draftKey, action, onSubmit, payload, head, setHead } = f;
  return (
    <form data-brouillon={draftKey ? "" : undefined} action={action} onSubmit={onSubmit} className="space-y-8">
      <BrouillonRetrouve f={f} />
      {initial.id && <input type="hidden" name="id" value={initial.id} />}
      {initial.id && <OpenedSince />}
      <input type="hidden" name="payload" value={payload} />
      {!initial.id && <PhotoDuPlat />}
      <NomEtPrix f={f} />
      <CategorieEtMarge f={f} />
      <Ingredients f={f} />
      <Etapes f={f} />
      <Allergenes f={f} />
      <div>
        <Label htmlFor="r-method">Notes, dressage, conservation</Label>
        <textarea
          id="r-method"
          rows={3}
          value={head.method}
          onChange={(e) => setHead({ ...head, method: e.target.value })}
          className="w-full rounded-btn border border-border px-3 py-2 text-sm text-fg"
        />
      </div>

      <PiedDeFiche f={f} />
    </form>
  );
}
