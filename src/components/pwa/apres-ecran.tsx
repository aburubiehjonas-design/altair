"use client";
import { useEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { ExplicationAuDoigt } from "@/components/ui/explication-au-doigt";
import { ecouterChiffre } from "@/lib/web/chiffre-ouvert";
import { suivreDeparts } from "@/lib/web/choix-suivis";
import { ecouterFocus } from "@/lib/web/focus-entier";
import { ecouterFocusPerdu } from "@/lib/web/focus-perdu";
import { ecouterMolette } from "@/lib/web/molette-nombre";
import { garderReponse } from "@/lib/web/reponse-rechargee";
import { ecouterReseauMuet } from "@/lib/web/reseau-muet";
import { nommeurOnglet } from "@/lib/web/titre-onglet";

const champs = () => document.querySelectorAll("main :is(input, select, textarea)");
/** La suite de la page peut arriver après l'adresse. */
const REPRISES_MS = [0, 150, 600, 2_000, 5_000, 10_000];

/** Veilles communes à toutes les pages, chargées une fois l'écran affiché (`MiseAJourAuto`) : aucune page n'en porte le poids. */
export function ApresEcran() {
  const adresse = `${usePathname()}?${useSearchParams()}`;
  const departs = useRef<ReturnType<typeof suivreDeparts> | null>(null);
  const nommer = useRef<ReturnType<typeof nommeurOnglet> | null>(null);

  useEffect(() => {
    const arrets = [
      garderReponse(),
      ecouterReseauMuet(),
      ecouterMolette(),
      ecouterChiffre(),
      ecouterFocus(),
      ecouterFocusPerdu(),
    ];
    const suivi = (departs.current = suivreDeparts());
    // Juste avant l'ouverture d'un lien : les champs arrivés depuis (fenêtre, liste déroulée) sont notés aussi.
    const lien = (e: Event) => {
      if (e.target instanceof Element && e.target.closest("a[href]")) suivi.noter(champs());
    };
    // Restaurant changé dans l'en-tête : la page change sans que son adresse change (C11-087).
    let reprises: ReturnType<typeof setTimeout>[] = [];
    const restaurant = (e: Event) => {
      if (!(e.target instanceof Element) || !e.target.closest("[data-restaurant-switcher]")) return;
      suivi.noter(champs());
      reprises.forEach(clearTimeout);
      reprises = REPRISES_MS.map((ms) => setTimeout(() => suivi.remettre(champs()), ms));
    };
    nommer.current = nommeurOnglet();
    suivi.noter(champs());
    document.addEventListener("click", lien, true);
    document.addEventListener("change", restaurant, true);
    return () => {
      arrets.forEach((arreter) => arreter());
      reprises.forEach(clearTimeout);
      document.removeEventListener("click", lien, true);
      document.removeEventListener("change", restaurant, true);
    };
  }, []);

  useEffect(() => {
    const t = REPRISES_MS.map((ms) =>
      setTimeout(() => {
        departs.current?.remettre(champs());
        nommer.current?.(location.pathname);
      }, ms),
    );
    return () => t.forEach(clearTimeout);
  }, [adresse]);

  return <ExplicationAuDoigt />;
}
