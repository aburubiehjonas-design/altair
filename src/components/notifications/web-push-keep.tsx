"use client";
import { useEffect } from "react";

/**
 * Navigateur abonné aux notifications (audit 360°, chantier 16) : la déconnexion retire l'appareil, pour qu'un ordinateur
 * partagé ne montre plus les alertes du compte quitté ; à la reconnexion de la même personne, il est remis à
 * l'ouverture. Le code n'est chargé que si l'autorisation a déjà été donnée ; rien dans les applications des stores.
 */
export function WebPushKeep({ userId, orgId }: { userId: string; orgId: string }) {
  useEffect(() => {
    if (/\bAltairApp\//.test(navigator.userAgent)) return;
    if (!("Notification" in window) || Notification.permission !== "granted" || !("serviceWorker" in navigator)) return;
    void import("@/lib/notify/web-push-client").then((m) => m.keepWebPush(false, userId)).catch(() => undefined);
  }, [userId, orgId]);
  return null;
}
