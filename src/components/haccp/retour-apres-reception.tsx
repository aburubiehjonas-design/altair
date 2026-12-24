"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";

/**
 * « Retour » depuis la réception qui vient d'être enregistrée : l'étape 1 du formulaire est restée dans l'historique (le
 * retour de l'étape 2 y mène). La rouvrir vide invitait à noter la livraison une deuxième fois : on ouvre la liste des
 * réceptions à la place (appli HACCP, tour 20).
 */
export function RetourApresReception({ liste }: { liste: string }) {
  const router = useRouter();
  useEffect(() => {
    const retour = () => {
      if (window.location.pathname === "/haccp/receptions/nouvelle") router.replace(liste);
    };
    window.addEventListener("popstate", retour);
    return () => window.removeEventListener("popstate", retour);
  }, [router, liste]);
  return null;
}
