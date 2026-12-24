"use client";
import { useEffect, useState } from "react";
import { estUnRetour } from "./retour-arriere";

// En mémoire seulement : fermer l'onglet ou recharger la page repart de zéro.
const garde = new Map<string, unknown>();
const cle = (nom: string) => `${window.location.pathname}${window.location.search} ${nom}`;

/**
 * Comme `useState`, mais le choix revient quand on rouvre la page par le retour en arrière : « Afficher les suivantes »,
 * « Mes favoris », page 2 d'une liste (audit 360°, chantier 11). Ouverte par un lien, la page repart de `initial`.
 */
export function useRetrouve<T>(nom: string, initial: T) {
  const etat = useState<T>(() => {
    if (!estUnRetour()) return initial;
    const c = cle(nom);
    return garde.has(c) ? (garde.get(c) as T) : initial;
  });
  const valeur = etat[0];
  useEffect(() => {
    garde.set(cle(nom), valeur);
  }, [nom, valeur]);
  return etat;
}
