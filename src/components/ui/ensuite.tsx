"use client";
import { startTransition, useEffect, useRef, useState, useSyncExternalStore, type ReactNode } from "react";
import { cibleAncre, montreCible } from "@/lib/web/ancre";
import { estUnRetour } from "@/lib/web/retour-arriere";

const jamais = () => () => {};
const petitEcran = () => window.matchMedia("(max-width: 767.98px)").matches;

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
  const duServeur = useSyncExternalStore(
    jamais,
    () => false,
    () => true,
  );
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
    // Une image d'abord : lancée tout de suite, la suite serait dessinée avec le haut.
    let t = 0;
    const image = requestAnimationFrame(() => {
      t = window.setTimeout(() => startTransition(() => setPret(true)));
    });
    // Onglet en arrière-plan : aucune image n'est dessinée, le contenu ne doit pas attendre.
    const secours = window.setTimeout(() => setPret(true), 1000);
    return () => {
      cancelAnimationFrame(image);
      window.clearTimeout(t);
      window.clearTimeout(secours);
    };
  }, [pret]);
  if (pret) return children;
  return lignes ? (
    <tr aria-hidden data-ensuite className="h-dvh" />
  ) : (
    <div aria-hidden data-ensuite className="min-h-dvh" />
  );
}
