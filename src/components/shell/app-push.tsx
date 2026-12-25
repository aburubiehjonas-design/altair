"use client";
import { useEffect, useRef, useState } from "react";
import { BellRing, X } from "lucide-react";
import { saveNativePushAction } from "@/app/(app)/notifications/actions";
import { saveTabletPushAction } from "@/app/tablette/actions";
import { registerDevice } from "@/lib/notify/android-channels";
import { safeNotificationHref, withNotice } from "@/lib/notify/notification-href";

/**
 * Notifications des applications des stores (v0.414, APP-003 de l'audit du 13/12/2026).
 *
 * L'application native expose le module @capacitor/push-notifications à la page (pont Capacitor, `window.Capacitor`) quand
 * elle a été construite avec les notifications. Ce composant, monté seulement dans une application des stores et pour un
 * compte connecté :
 *  - renvoie le jeton de l'appareil au serveur à chaque ouverture si l'autorisation est déjà donnée (le jeton peut changer) ;
 *  - sinon propose une fois « Recevoir les alertes sur ce téléphone » (Apple demande d'expliquer avant la question du système) ;
 *  - ouvre la bonne page quand on touche une notification.
 * Sans le module (ancienne version de l'application, ou notifications pas encore configurées) : rien ne s'affiche.
 */
type Perm = "granted" | "denied" | "prompt" | "prompt-with-rationale";
interface PushPlugin {
  checkPermissions(): Promise<{ receive: Perm }>;
  requestPermissions(): Promise<{ receive: Perm }>;
  register(): Promise<void>;
  createChannel?: (channel: object) => Promise<void>;
  addListener(event: string, fn: (data: unknown) => void): Promise<{ remove: () => Promise<void> }>;
}
interface CapacitorGlobal {
  isNativePlatform?: () => boolean;
  isPluginAvailable?: (name: string) => boolean;
  getPlatform?: () => string;
  Plugins?: Record<string, unknown>;
  registerPlugin?: (name: string) => unknown;
}

const ASKED = "altair.notifications-app.proposees";

function plugin(): { push: PushPlugin; platform: string } | null {
  const cap = (window as unknown as { Capacitor?: CapacitorGlobal }).Capacitor;
  if (!cap?.isNativePlatform?.() || !cap.isPluginAvailable?.("PushNotifications")) return null;
  const push = (cap.Plugins?.PushNotifications ?? cap.registerPlugin?.("PushNotifications")) as PushPlugin | undefined;
  return push ? { push, platform: cap.getPlatform?.() ?? "android" } : null;
}

/** Le module de notifications de l'application des stores est-il là ? */
export const nativePushAvailable = () => typeof window !== "undefined" && plugin() !== null;

/** Demande l'autorisation puis enregistre l'appareil (le jeton arrive par l'écouteur « registration » d'AppPushBridge). */
export async function activateNativePush(): Promise<string> {
  const p = plugin();
  if (!p) return "Cette version de l'application ne reçoit pas encore de notifications.";
  const { receive } = await p.push.requestPermissions();
  if (receive !== "granted")
    return "Notifications refusées : autorisez-les pour cette application dans les réglages du téléphone.";
  await registerDevice(p.push, p.platform);
  return "Ce téléphone recevra les notifications.";
}

/**
 * `tablette` (AP2-11, v0.776) : tablette ou téléphone HACCP appairé, sans compte : le jeton est rangé sous l'appareil et
 * reçoit les alertes de sonde de son établissement (texte de la proposition adapté).
 */
export function AppPushBridge({ tablette = false }: { tablette?: boolean } = {}) {
  const [ask, setAsk] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const ref = useRef<ReturnType<typeof plugin>>(null);

  useEffect(() => {
    const p = plugin();
    ref.current = p;
    if (!p) return;
    const handles: Promise<{ remove: () => Promise<void> }>[] = [
      p.push.addListener("registration", (t) => {
        const token = (t as { value?: string }).value;
        if (token)
          void (tablette ? saveTabletPushAction : saveNativePushAction)({ platform: p.platform, token }).then((r) => {
            if (r.status === "error") setMsg(r.message);
          });
      }),
      p.push.addListener("pushNotificationActionPerformed", (a) => {
        const data = (a as { notification?: { data?: { href?: unknown; notice?: unknown } } }).notification?.data;
        const href = safeNotificationHref(data?.href);
        const open = (to: string | null) => {
          if (to) window.location.assign(to);
        };
        const notice = data?.notice;
        if (typeof notice !== "string") return open(href);
        // Touchée = lue dans la cloche ; la page s'ouvre au bout d'une demi-seconde, même sans réponse.
        const read = fetch(`/api/notifications/lue?n=${encodeURIComponent(notice)}`, {
          method: "POST",
          keepalive: true,
        }).catch(() => undefined);
        void Promise.race([read, new Promise((r) => setTimeout(r, 500))]).then((res) => {
          // Déconnecté (C16-132) : l'adresse garde l'alerte, elle sera lue après la connexion.
          const out = res instanceof Response && res.status === 401;
          open(out && href ? withNotice(href, notice) : href);
        });
      }),
    ];
    void p.push
      .checkPermissions()
      .then(({ receive }) => {
        if (receive === "granted") return registerDevice(p.push, p.platform);
        let asked = false;
        try {
          asked = window.localStorage.getItem(ASKED) === "1";
        } catch {
          /* stockage indisponible */
        }
        if (receive !== "denied" && !asked) setAsk(true);
      })
      .catch(() => undefined);
    return () => {
      for (const h of handles) void h.then((x) => x.remove()).catch(() => undefined);
    };
  }, [tablette]);

  const later = () => {
    try {
      window.localStorage.setItem(ASKED, "1");
    } catch {
      /* rien */
    }
    setAsk(false);
  };
  const enable = async () => {
    const p = ref.current;
    later();
    if (!p) return;
    try {
      const { receive } = await p.push.requestPermissions();
      if (receive === "granted") await registerDevice(p.push, p.platform);
      else setMsg("Notifications refusées : vous pourrez les autoriser plus tard dans les réglages du téléphone.");
    } catch {
      setMsg("Les notifications n'ont pas pu être activées sur ce téléphone.");
    }
  };

  if (!ask && !msg) return null;
  return (
    <div
      role="status"
      className="print:hidden mb-4 flex items-start gap-3 rounded-xl border border-accent/30 bg-accent-soft px-4 py-3 text-sm"
    >
      <BellRing className="mt-0.5 h-4 w-4 shrink-0 text-accent" aria-hidden />
      <div className="flex-1">
        {ask ? (
          <>
            <p className="font-semibold">
              {tablette ? "Recevoir les alertes HACCP sur cet appareil ?" : "Recevoir les alertes sur ce téléphone ?"}
            </p>
            <p className="mt-0.5 text-muted">
              {tablette
                ? "Une chambre froide ou un frigo hors plage (sonde connectée) s'affiche ici, même application fermée."
                : "Par exemple un relevé HACCP en retard ou votre planning modifié, même application fermée. Vous choisissez les sujets dans Notifications."}
            </p>
            <div className="mt-2 flex gap-2">
              <button
                type="button"
                onClick={() => void enable()}
                className="inline-flex h-11 items-center rounded-xl bg-accent px-4 text-sm font-semibold text-white hover:bg-accent-strong"
              >
                Activer
              </button>
              <button
                type="button"
                onClick={later}
                className="inline-flex h-11 items-center rounded-xl px-3 text-sm text-muted hover:text-fg"
              >
                Plus tard
              </button>
            </div>
          </>
        ) : (
          <p>{msg}</p>
        )}
      </div>
      <button
        type="button"
        onClick={() => {
          later();
          setMsg(null);
        }}
        aria-label="Masquer"
        className="-my-1.5 -mr-2 grid h-11 w-11 shrink-0 place-items-center rounded-lg text-muted hover:text-fg"
      >
        <X className="h-4 w-4" />
      </button>
    </div>
  );
}
