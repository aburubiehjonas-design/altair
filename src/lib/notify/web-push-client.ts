import { keepWebPushAction } from "@/app/(app)/notifications/actions";
import { deviceLabel } from "./device-label";

/** Web Push côté navigateur : abonnement déjà pris, nom de l'appareil, remise en place après une déconnexion. */
const OWNER = "altair.notifications-navigateur.compte";

export function b64ToBytes(b64: string) {
  const s = atob((b64 + "=".repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

export function webPushInput(sub: PushSubscription) {
  const j = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  return { endpoint: j.endpoint, keys: j.keys, label: deviceLabel(navigator.userAgent) };
}

/**
 * Remet cet appareil pour la personne connectée, si c'est elle qui l'avait activé (`userId`), ou retient qui vient de
 * l'activer (`justActivated`). Rien si le navigateur n'est pas abonné.
 */
export async function keepWebPush(justActivated: boolean, userId?: string): Promise<void> {
  const reg = await navigator.serviceWorker?.getRegistration("/");
  const sub = await reg?.pushManager?.getSubscription();
  if (!sub) return;
  const mine = justActivated || (!!userId && window.localStorage.getItem(OWNER) === userId);
  const r = await keepWebPushAction({ ...webPushInput(sub), mine });
  if (r.active) window.localStorage.setItem(OWNER, r.userId);
}
