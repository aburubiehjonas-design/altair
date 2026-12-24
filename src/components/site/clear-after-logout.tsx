"use client";
import { useEffect } from "react";
import { oublierSaisie } from "@/lib/web/cle-saisie";

/**
 * Accueil public après une déconnexion (audit 360°, chantier 13, tour 9). Dans le navigateur, « Se déconnecter » mène à
 * « / » et non à la page de connexion, seule à effacer les copies gardées sur l'appareil. « / » ne montre cette page qu'à
 * un visiteur sans session ; sur « /decouvrir », ouvert aussi par une personne connectée, rien n'est effacé. Le code n'est
 * chargé que si l'appareil a déjà servi à ALTAIR : un visiteur du site ne télécharge rien de plus.
 */
export function ClearAfterLogout() {
  useEffect(() => {
    if (window.location.pathname !== "/") return;
    oublierSaisie();
    if (!("caches" in window)) return;
    void caches
      .keys()
      .then(async (keys) => {
        if (keys.some((k) => k.startsWith("altair-"))) (await import("@/lib/pwa/effacer-copies")).effacerCopies();
      })
      .catch(() => {});
  }, []);
  return null;
}
