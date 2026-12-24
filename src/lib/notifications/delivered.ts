/**
 * Alertes encore affichées par le téléphone ou l'ordinateur (audit 360°, chantier 16, tour 11). Lues ou réglées dans ALTAIR,
 * elles restaient sur l'écran verrouillé et dans le centre de notifications, à effacer une par une.
 * `null` : cet appareil n'affiche rien, ou ne sait pas le dire.
 */
type NativePush = {
  getDeliveredNotifications?: () => Promise<{ notifications: unknown[] }>;
  removeAllDeliveredNotifications?: () => Promise<void>;
};
type Bridge = {
  isNativePlatform?: () => boolean;
  isPluginAvailable?: (name: string) => boolean;
  Plugins?: { PushNotifications?: NativePush };
  registerPlugin?: (name: string) => NativePush;
};

export async function shownOnDevice(): Promise<{ clear: () => void } | null> {
  try {
    const cap = (window as unknown as { Capacitor?: Bridge }).Capacitor;
    if (cap?.isNativePlatform?.()) {
      if (!cap.isPluginAvailable?.("PushNotifications")) return null;
      const push = cap.Plugins?.PushNotifications ?? cap.registerPlugin?.("PushNotifications");
      const list = (await push?.getDeliveredNotifications?.())?.notifications;
      return list?.length
        ? { clear: () => void push?.removeAllDeliveredNotifications?.().catch(() => undefined) }
        : null;
    }
    const reg = await navigator.serviceWorker?.getRegistration();
    const list = (await reg?.getNotifications?.()) ?? [];
    return list.length ? { clear: () => list.forEach((x) => x.close()) } : null;
  } catch {
    return null; // appareil qui ne sait pas répondre : ses alertes restent, comme avant
  }
}
