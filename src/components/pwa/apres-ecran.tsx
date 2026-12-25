"use client";
import { useEffect, useRef } from "react";
import { usePathname, useSearchParams } from "next/navigation";
import { ExplicationAuDoigt } from "@/components/ui/explication-au-doigt";
import { suivreDeparts } from "@/lib/web/choix-suivis";
import { garderReponse } from "@/lib/web/reponse-rechargee";
import { ecouterReseauMuet } from "@/lib/web/reseau-muet";

const champs = () => document.querySelectorAll("main :is(input, select, textarea)");
/** La suite de la page peut arriver après l'adresse. */
const REPRISES_MS = [0, 150, 600, 2_000, 5_000];

/** Veilles communes à toutes les pages, chargées une fois l'écran affiché (`MiseAJourAuto`) : aucune page n'en porte le poids. */
export function ApresEcran() {
  const adresse = `${usePathname()}?${useSearchParams()}`;
  const departs = useRef<ReturnType<typeof suivreDeparts> | null>(null);

  useEffect(() => {
    const arrets = [garderReponse(), ecouterReseauMuet()];
    const suivi = (departs.current = suivreDeparts());
    // Juste avant l'ouverture d'un lien : les champs arrivés depuis (fenêtre, liste déroulée) sont notés aussi.
    const lien = (e: Event) => {
      if (e.target instanceof Element && e.target.closest("a[href]")) suivi.noter(champs());
    };
    suivi.noter(champs());
    document.addEventListener("click", lien, true);
    return () => {
      arrets.forEach((arreter) => arreter());
      document.removeEventListener("click", lien, true);
    };
  }, []);

  useEffect(() => {
    const t = REPRISES_MS.map((ms) => setTimeout(() => departs.current?.remettre(champs()), ms));
    return () => t.forEach(clearTimeout);
  }, [adresse]);

  return <ExplicationAuDoigt />;
}
