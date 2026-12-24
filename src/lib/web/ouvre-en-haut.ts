"use client";
import { usePathname } from "next/navigation";
import { useEffect, useLayoutEffect } from "react";

/** Vrai quand l'écran doit remonter : nouvelle page, sans ancre (« #… »), et pas un retour en arrière. */
export function doitRemonter(avant: string, apres: string, retourVers: string | null, ancre: string) {
  return avant !== apres && retourVers !== apres && !ancre;
}

// Gardés hors du composant : passer de Mon espace au logiciel change de bandeau, donc de composant.
let vu: string | null = null;
let retour: string | null = null;

/**
 * Une nouvelle page s'ouvre toujours en haut. Next.js ne remonte pas quand le début de la page est « dans l'écran » :
 * depuis le bas d'une longue page vers une courte, il laissait le titre caché sous le bandeau fixe (audit 360°,
 * chantier 11). Le retour en arrière garde la position rendue par le navigateur ; un filtre ou un onglet (« ?… »)
 * garde la sienne (KeepScroll).
 */
export function useOuvreEnHaut() {
  const path = usePathname();
  useEffect(() => {
    const onPop = () => {
      retour = window.location.pathname;
    };
    window.addEventListener("popstate", onPop);
    return () => window.removeEventListener("popstate", onPop);
  }, []);
  useLayoutEffect(() => {
    const monte = vu !== null && doitRemonter(vu, path, retour, window.location.hash);
    if (vu !== path) retour = null;
    vu = path;
    if (monte && window.scrollY > 0) window.scrollTo({ top: 0, behavior: "instant" as ScrollBehavior });
  }, [path]);
}
