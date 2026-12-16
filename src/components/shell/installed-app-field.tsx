"use client";
import { isInstalledApp, useClientValue } from "@/lib/react/use-client-value";

/**
 * Champ caché d'un formulaire de déconnexion (v0.309) : « 1 » quand la page tourne dans une application installée
 * (icône sur l'écran d'accueil), pour revenir à la connexion du module plutôt qu'au site public.
 */
export function InstalledAppField() {
  const installed = useClientValue(isInstalledApp, false);
  return <input type="hidden" name="installe" value={installed ? "1" : "0"} />;
}
