"use client";
/**
 * Affichage par étapes des longues listes (audit vitesse du 21/12, tours 1 à 6).
 * Le serveur n'écrit que les `first` premières lignes dans le HTML ; dès que la page est interactive, le reste arrive
 * par paquets de `step` lignes, chacun dans une transition (le téléphone reste réactif pendant ce temps).
 * Au bout de quelques dizaines de millisecondes, la liste est complète et identique à l'ancienne : rien n'est retiré,
 * seule la première image arrive plus tôt et plus légère.
 * Au retour en arrière, tout d'un coup : une liste encore courte empêchait de revenir à la ligne quittée.
 * Au téléphone, en passant d'une page à l'autre, `telephone` lignes suffisent à remplir l'écran : les autres attendent que
 * la page soit affichée (tour 58).
 */
import { startTransition, useEffect, useState } from "react";
import { petitEcran, useDuServeur } from "@/components/ui/du-serveur";
import { apresImage } from "@/lib/web/apres-image";
import { estUnRetour } from "@/lib/web/retour-arriere";

export function useStaged(total: number, first = 30, step = 120, telephone = 12): number {
  const duServeur = useDuServeur();
  const [shown, setShown] = useState(() => {
    if (estUnRetour()) return Math.max(first, total);
    return !duServeur && petitEcran() ? Math.min(first, telephone) : first;
  });
  useEffect(() => {
    if (shown >= total) return;
    const suite = () => startTransition(() => setShown((n) => n + step));
    // Début raccourci pour le téléphone : l'image d'abord, sinon la suite serait dessinée avec elle.
    if (shown < first) return apresImage(suite);
    const t = setTimeout(suite, 0);
    return () => clearTimeout(t);
  }, [shown, total, step, first]);
  return Math.min(shown, total);
}
