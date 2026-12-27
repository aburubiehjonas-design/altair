"use client";
import { startTransition, useEffect, useRef, useState, type ReactNode } from "react";
import { petitEcran, useDuServeur } from "@/components/ui/du-serveur";
import { cibleAncre, montreCible } from "@/lib/web/ancre";
import { apresImage } from "@/lib/web/apres-image";
import { estUnRetour } from "@/lib/web/retour-arriere";

/**
 * Bas d'une longue page : dessiné juste après le haut, sans rien demander à la personne (audit 360°, chantier 10, tour 17).
 * En passant d'une page à l'autre, le téléphone montrait la nouvelle page seulement une fois tous ses tableaux prêts, même
 * loin sous l'écran. Le haut s'affiche maintenant d'abord ; le reste suit dans une transition, qui laisse passer les gestes.
 *
 * Tout est là d'emblée quand la page vient du serveur (première ouverture, impression, sans JavaScript) et au retour en
 * arrière (sinon la position quittée est perdue).
 * La hauteur d'un écran est réservée en attendant : ce qui suit ne saute pas sous les yeux.
 */
export function Ensuite({
  lignes = false,
  telephone = false,
  children,
}: {
  /** Le contenu est fait de lignes de tableau (<tr>). */
  lignes?: boolean;
  /** Sous l'écran d'un téléphone seulement : sur un écran plus large, ce contenu se voit tout de suite et n'attend pas. */
  telephone?: boolean;
  children: ReactNode;
}) {
  const duServeur = useDuServeur();
  const [pret, setPret] = useState(() => duServeur || estUnRetour() || (telephone && !petitEcran()));
  const ancreAttendue = useRef(false);
  useEffect(() => {
    if (pret) {
      const cible = ancreAttendue.current && cibleAncre();
      ancreAttendue.current = false;
      if (cible) montreCible(cible);
      return;
    }
    // L'endroit visé (« #plats ») n'est pas encore là : on y va dès qu'il est dessiné.
    ancreAttendue.current = window.location.hash !== "" && !cibleAncre();
    return apresImage(() => startTransition(() => setPret(true)));
  }, [pret]);
  if (pret) return children;
  return lignes ? (
    <tr aria-hidden data-ensuite className="h-dvh" />
  ) : (
    <div aria-hidden data-ensuite className="min-h-dvh" />
  );
}
