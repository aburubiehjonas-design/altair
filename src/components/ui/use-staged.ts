"use client";
/**
 * Affichage par étapes des longues listes (audit vitesse du 21/12, tours 1 à 6).
 * Le serveur n'écrit que les `first` premières lignes dans le HTML ; dès que la page est interactive, le reste arrive
 * par paquets de `step` lignes, chacun dans une transition (le téléphone reste réactif pendant ce temps).
 * Au bout de quelques dizaines de millisecondes, la liste est complète et identique à l'ancienne : rien n'est retiré,
 * seule la première image arrive plus tôt et plus légère.
 * Au retour en arrière, tout d'un coup : une liste encore courte empêchait de revenir à la ligne quittée.
 */
import { startTransition, useEffect, useState } from "react";
import { estUnRetour } from "@/lib/web/retour-arriere";

export function useStaged(total: number, first = 30, step = 120): number {
  const [shown, setShown] = useState(() => (estUnRetour() ? Math.max(first, total) : first));
  useEffect(() => {
    if (shown >= total) return;
    const t = setTimeout(() => startTransition(() => setShown((n) => n + step)), 0);
    return () => clearTimeout(t);
  }, [shown, total, step]);
  return Math.min(shown, total);
}
