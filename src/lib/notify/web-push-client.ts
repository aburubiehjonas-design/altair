import { keepWebPushAction } from "@/app/(app)/notifications/actions";
import { deviceLabel } from "./device-label";

/** Web Push côté navigateur : abonnement déjà pris, remise en place après une déconnexion. */
export function b64ToBytes(b64: string) {
  const s = atob((b64 + "=".repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}

export function webPushInput(sub: PushSubscription) {
  const j = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
  return { endpoint: j.endpoint, keys: j.keys, label: deviceLabel(navigator.userAgent) };
}

/** Redonne cet appareil à la personne connectée si sa déconnexion l'avait retiré (décidé par le serveur). */
export async function keepWebPush(): Promise<void> {
  const reg = await navigator.serviceWorker?.getRegistration("/");
  const sub = await reg?.pushManager?.getSubscription();
  if (sub) await keepWebPushAction(webPushInput(sub));
}
