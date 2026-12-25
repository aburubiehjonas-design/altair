"use client";
import { useEffect, useRef } from "react";
import { oublierFichiers } from "@/lib/web/oublier-fichiers";
import { isInstalledApp, useClientValue } from "@/lib/react/use-client-value";

/** Copies de pages gardées par `public/sw.js` pour les zones sans réseau. */
async function forgetKeptPages() {
  if (!("caches" in window)) return;
  for (const k of await caches.keys()) if (k.startsWith("altair-")) await caches.delete(k);
}

/**
 * Champ caché d'un formulaire de déconnexion (v0.309) : « 1 » quand la page tourne dans une application installée
 * (icône sur l'écran d'accueil), pour revenir à la connexion du module plutôt qu'au site public.
 * À l'envoi, les pages gardées hors réseau sont effacées de l'appareil (v0.866) : `sw.js` ne le faisait qu'en passant par
 * /login, alors que la déconnexion sur le web revient au site public. Les photos et documents aussi (C13-148).
 */
export function InstalledAppField() {
  const installed = useClientValue(isInstalledApp, false);
  const field = useRef<HTMLInputElement>(null);
  useEffect(() => {
    const form = field.current?.form;
    if (!form) return;
    const forget = () => {
      void forgetKeptPages().catch(() => {});
      oublierFichiers();
    };
    form.addEventListener("submit", forget);
    return () => form.removeEventListener("submit", forget);
  }, []);
  return <input ref={field} type="hidden" name="installe" value={installed ? "1" : "0"} />;
}
