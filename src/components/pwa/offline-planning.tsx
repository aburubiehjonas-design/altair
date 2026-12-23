"use client";
import { RECEPTION_DRAFT_PREFIX } from "@/lib/haccp/reception-draft";
import { useEffect, useState } from "react";

/**
 * Mon planning sans réseau (audit RH R-16) : enregistre le service worker (qui garde les pages de /mon-planning) et
 * signale quand la page affichée est la dernière copie gardée sur le téléphone.
 */
export function OfflinePlanning() {
  const [offline, setOffline] = useState(false);
  useEffect(() => {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    const update = () => setOffline(!navigator.onLine);
    update();
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    return () => {
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
    };
  }, []);
  if (!offline) return null;
  return (
    <p
      role="status"
      data-offline-banner
      className="mb-4 rounded-xl bg-wait-soft-2 px-4 py-2.5 text-sm font-medium text-wait-ink"
    >
      Hors connexion : vous voyez le dernier planning enregistré sur ce téléphone.
    </p>
  );
}

/** Page de connexion ou appareil déconnecté : efface la copie de Mon planning gardée sur l'appareil (déconnexion, session expirée). */
export function ClearOfflineCopy() {
  useEffect(() => {
    if ("caches" in window)
      for (const k of ["altair-mon-planning-v1", "altair-mon-planning-v2"]) caches.delete(k).catch(() => {});
    // Réception HACCP commencée sur cet appareil : ne se montre pas à la personne suivante. Les relevés en attente d'envoi restent.
    try {
      for (const k of Object.keys(localStorage)) if (k.startsWith(RECEPTION_DRAFT_PREFIX)) localStorage.removeItem(k);
    } catch {
      /* stockage indisponible */
    }
  }, []);
  return null;
}
