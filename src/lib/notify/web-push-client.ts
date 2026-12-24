import { keepWebPushAction, savePushAction } from "@/app/(app)/notifications/actions";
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

/** Abonnement neuf : celui que le navigateur garde peut être éteint chez Google ou Mozilla. */
export async function freshSubscription(reg: ServiceWorkerRegistration, key: string) {
  await (await reg.pushManager.getSubscription())?.unsubscribe();
  return reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) });
}

/**
 * Redonne cet appareil à la personne connectée si sa déconnexion l'avait retiré, ou lui prend un abonnement neuf s'il a
 * changé ou s'est éteint tout seul (décidé par le serveur).
 */
export async function keepWebPush(): Promise<void> {
  const reg = await navigator.serviceWorker?.getRegistration("/");
  const sub = await reg?.pushManager?.getSubscription();
  if (!reg?.pushManager) return;
  const key = await keepWebPushAction(sub ? webPushInput(sub) : null);
  if (key) await savePushAction(webPushInput(await freshSubscription(reg, key)));
}
