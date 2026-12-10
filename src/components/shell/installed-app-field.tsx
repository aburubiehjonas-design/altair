"use client";
import { useEffect, useState } from "react";

/**
 * Champ caché d'un formulaire de déconnexion (v0.307) : « 1 » quand la page tourne dans une application installée
 * (icône sur l'écran d'accueil), pour revenir à la connexion du module plutôt qu'au site public.
 */
export function InstalledAppField() {
  const [installed, setInstalled] = useState(false);
  useEffect(() => {
    setInstalled(window.matchMedia("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true);
  }, []);
  return <input type="hidden" name="installe" value={installed ? "1" : "0"} />;
}
