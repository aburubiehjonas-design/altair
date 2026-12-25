"use client";
import { useState } from "react";
import { CHAMPS_LUS, champsLus } from "@/lib/web/saisie-fusion";

/**
 * Valeur affichée à l'ouverture du formulaire, puis après chaque enregistrement réussi (`reponse`). Elle ne suit pas la page,
 * qui se rafraîchit seule derrière la saisie : sinon une case restée ancienne passerait pour une correction.
 */
function useLuALouverture(valeur: string, reponse: { status: string }): string {
  const [lu, setLu] = useState(valeur);
  const [vue, setVue] = useState(reponse);
  if (vue !== reponse) {
    setVue(reponse);
    if (reponse.status === "success") setLu(valeur);
  }
  return lu;
}

/** À poser dans un formulaire : une case que la personne n'a pas touchée garde ce qu'un collègue y a mis entre-temps. */
export function ChampsLus({
  valeurs,
  reponse,
}: {
  valeurs: Record<string, string | null | undefined>;
  reponse: { status: string };
}) {
  return <input type="hidden" name={CHAMPS_LUS} value={useLuALouverture(champsLus(valeurs), reponse)} />;
}

/** Une seule valeur, sous le nom voulu (unité d'un produit). */
export function ValeurLue({ name, valeur, reponse }: { name: string; valeur: string; reponse: { status: string } }) {
  return <input type="hidden" name={name} value={useLuALouverture(valeur, reponse)} />;
}
