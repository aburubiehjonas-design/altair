"use client";
import { useEffect } from "react";
import { oublierOnglet } from "@/lib/web/cle-saisie";

/** L'appareil garde-t-il une trace d'ALTAIR dans son stockage ? */
function aServi(): boolean {
  try {
    return Object.keys(localStorage).some((k) => k.startsWith("altair"));
  } catch {
    return false; // stockage refusé par le navigateur
  }
}

/**
 * Accueil public après une déconnexion (audit 360°, chantier 13, tour 9). Dans le navigateur, « Se déconnecter » mène à
 * « / » et non à la page de connexion, seule à effacer les copies gardées sur l'appareil. « / » ne montre cette page qu'à
 * un visiteur sans session ; sur « /decouvrir », ouvert aussi par une personne connectée, rien n'est effacé. Le code n'est
 * chargé que si l'appareil a déjà servi à ALTAIR : un visiteur du site ne télécharge rien de plus.
 */
export function ClearAfterLogout() {
  useEffect(() => {
    if (window.location.pathname !== "/") return;
    oublierOnglet();
    const effacer = async () => (await import("@/lib/pwa/effacer-copies")).effacerCopies();
    // Un ordinateur garde des saisies HACCP commencées sans avoir de page hors réseau : les deux traces comptent (C13-142).
    if (aServi()) return void effacer().catch(() => {});
    if (!("caches" in window)) return;
    void caches
      .keys()
      .then((keys) => (keys.some((k) => k.startsWith("altair-")) ? effacer() : undefined))
      .catch(() => {});
  }, []);
  return null;
}
