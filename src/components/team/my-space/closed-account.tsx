"use client";
import { useEffect, useRef } from "react";
import { usePathname } from "next/navigation";
import { signalApres } from "@/lib/web/demande-json";
import { QUESTION_MS, VEILLE_MS, etatDuCompte } from "@/lib/web/compte-ferme";

/**
 * Téléphone perdu ou prêté (appli Planning, tour 223) : déconnecté depuis un autre appareil, il montrait encore le planning, les
 * heures et les congés tant que personne ne touchait un onglet. À chaque retour dans l'appli, puis toutes les deux minutes écran
 * allumé, il demande si le compte est toujours ouvert ; sinon la page se recharge et rend la connexion, qui efface aussi les
 * copies gardées. Une saisie en cours reste : l'envoi a son propre message (`RefusalNotice`).
 */
export function ClosedAccount({ owner }: { owner: string }) {
  const page = usePathname();
  const saisie = useRef(false);
  // Une lettre tapée dans une recherche ne coupe la surveillance que sur sa page (tour 225).
  useEffect(() => {
    saisie.current = false;
  }, [page]);
  useEffect(() => {
    let vu = Date.now();
    const demander = async () => {
      if (
        document.visibilityState !== "visible" ||
        !navigator.onLine ||
        saisie.current ||
        Date.now() - vu < QUESTION_MS
      )
        return;
      vu = Date.now();
      if ((await etatDuCompte(owner, signalApres(5000))) === "ferme" && !saisie.current) window.location.reload();
    };
    const taper = () => {
      saisie.current = true;
    };
    const fini = () => {
      saisie.current = false;
    };
    const go = () => void demander();
    const veille = setInterval(go, VEILLE_MS);
    document.addEventListener("visibilitychange", go);
    window.addEventListener("online", go);
    document.addEventListener("input", taper, true);
    document.addEventListener("submit", fini, true);
    return () => {
      clearInterval(veille);
      document.removeEventListener("visibilitychange", go);
      window.removeEventListener("online", go);
      document.removeEventListener("input", taper, true);
      document.removeEventListener("submit", fini, true);
    };
  }, [owner]);
  return null;
}
