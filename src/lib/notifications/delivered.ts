/**
 * Alertes encore affichées par le téléphone ou l'ordinateur (audit 360°, chantier 16, tour 11). Lues ou réglées dans ALTAIR,
 * elles restaient sur l'écran verrouillé et dans le centre de notifications, à effacer une par une.
 * `null` : cet appareil n'affiche rien, ou ne sait pas le dire.
 */
type NativeAlert = { id?: string; tag?: string; data?: { notice?: unknown } };
type NativePush = {
  getDeliveredNotifications?: () => Promise<{ notifications: NativeAlert[] }>;
  removeDeliveredNotifications?: (o: { notifications: NativeAlert[] }) => Promise<void>;
  removeAllDeliveredNotifications?: () => Promise<void>;
};
type Bridge = {
  isNativePlatform?: () => boolean;
  isPluginAvailable?: (name: string) => boolean;
  Plugins?: { PushNotifications?: NativePush };
  registerPlugin?: (name: string) => NativePush;
};
export type ShownAlerts = {
  /** Ce qui désigne chaque alerte pour le serveur : son identifiant, ou son étiquette (Android ne rend pas l'identifiant). */
  refs: string[];
  /** Efface tout ce qui était affiché. */
  clear: () => void;
  /** Efface seulement celles-là. */
  drop: (refs: readonly string[]) => void;
};

const text = (v: unknown) => (typeof v === "string" && v ? v : null);
const known = <T>(list: T[], ref: (x: T) => string | null) => list.map(ref).filter((r): r is string => !!r);

export async function shownOnDevice(): Promise<ShownAlerts | null> {
  try {
    const cap = (window as unknown as { Capacitor?: Bridge }).Capacitor;
    if (cap?.isNativePlatform?.()) {
      if (!cap.isPluginAvailable?.("PushNotifications")) return null;
      const push = cap.Plugins?.PushNotifications ?? cap.registerPlugin?.("PushNotifications");
      const list = (await push?.getDeliveredNotifications?.())?.notifications;
      if (!list?.length) return null;
      const ref = (x: NativeAlert) => text(x.data?.notice) ?? text(x.tag);
      return {
        refs: known(list, ref),
        clear: () => void push?.removeAllDeliveredNotifications?.().catch(() => undefined),
        drop: (refs) => {
          const gone = list
            .filter((x) => refs.includes(ref(x) ?? ""))
            .map(({ id, tag }) => ({ id, ...(tag && { tag }) }));
          if (gone.length) void push?.removeDeliveredNotifications?.({ notifications: gone }).catch(() => undefined);
        },
      };
    }
    const reg = await navigator.serviceWorker?.getRegistration();
    const list = (await reg?.getNotifications?.()) ?? [];
    const ref = (x: Notification) => text((x.data as { notice?: unknown } | null)?.notice);
    return list.length
      ? {
          refs: known(list, ref),
          clear: () => list.forEach((x) => x.close()),
          drop: (refs) => list.filter((x) => refs.includes(ref(x) ?? "")).forEach((x) => x.close()),
        }
      : null;
  } catch {
    return null; // appareil qui ne sait pas répondre : ses alertes restent, comme avant
  }
}
