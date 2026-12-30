"use client";
import { useEffect, useRef, useState } from "react";
import { BellRing, X } from "lucide-react";
import { saveNativePushAction } from "@/app/(app)/notifications/actions";
import { saveTabletPushAction } from "@/app/tablette/actions";
import { registerDevice } from "@/lib/notify/android-channels";
import {
  annoncerIssue,
  attendreIssue,
  proposerNotifications,
  RECUES,
  REFUSEES,
  SANS_REPONSE,
  type PermissionApp,
} from "@/lib/notify/app-permission";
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
interface PushPlugin {
  checkPermissions(): Promise<{ receive: PermissionApp }>;
  requestPermissions(): Promise<{ receive: PermissionApp }>;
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

/** Le téléphone peut ne jamais répondre à la demande de jeton : un nouvel essai reste possible après ce délai. */
const ENTRE_ESSAIS_MS = 30_000;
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
  if (receive !== "granted") return REFUSEES;
  // La réponse du serveur, pas seulement l'accord de la personne : sans réseau, « recevra » était faux (tour 229).
  const issue = attendreIssue();
  await registerDevice(p.push, p.platform);
  return (await issue).message;
}

/** Les notifications sont-elles bloquées dans les réglages du téléphone ? null : pas dans l'application, ou sans réponse. */
export async function nativePushPermission(): Promise<PermissionApp | null> {
  return (
    plugin()
      ?.push.checkPermissions()
      .then((x) => x.receive)
      .catch(() => null) ?? null
  );
}

/**
 * `tablette` (AP2-11, v0.776) : tablette ou téléphone HACCP appairé, sans compte : le jeton est rangé sous l'appareil et
 * reçoit les alertes de sonde de son établissement (texte de la proposition adapté).
 */
export function AppPushBridge({ tablette = false }: { tablette?: boolean } = {}) {
  const [ask, setAsk] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const ref = useRef<ReturnType<typeof plugin>>(null);
  /** Refus affiché : à remplacer par la bonne nouvelle quand la personne revient des réglages. */
  const refus = useRef(false);

  useEffect(() => {
    const p = plugin();
    ref.current = p;
    if (!p) return;
    let enregistre = false;
    let enCours = 0;
    const issue = (ok: boolean, message: string) => {
      enregistre = ok;
      enCours = 0;
      annoncerIssue({ ok, message });
      if (ok && refus.current) {
        refus.current = false;
        setMsg(message);
      }
    };
    const handles: Promise<{ remove: () => Promise<void> }>[] = [
      p.push.addListener("registration", (t) => {
        const token = (t as { value?: string }).value;
        if (!token) return;
        void (tablette ? saveTabletPushAction : saveNativePushAction)({ platform: p.platform, token }).then(
          (r) => {
            issue(r.status !== "error", r.status === "error" ? (r.message ?? SANS_REPONSE) : RECUES);
            if (r.status === "error") setMsg(r.message);
          },
          // Réseau coupé : nouvel essai au prochain retour dans l'application.
          () => issue(false, SANS_REPONSE),
        );
      }),
      p.push.addListener("registrationError", () => issue(false, SANS_REPONSE)),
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
    /** Lue à l'ouverture, puis à chaque retour : la personne a pu tout autoriser dans les réglages du téléphone. */
    const verifier = async (ouverture: boolean) => {
      if (enregistre || Date.now() - enCours < ENTRE_ESSAIS_MS) return;
      try {
        const { receive } = await p.push.checkPermissions();
        if (receive === "granted") {
          setAsk(false);
          enCours = Date.now();
          await registerDevice(p.push, p.platform);
          return;
        }
        if (!ouverture) return;
        let garde: string | null = "1";
        try {
          garde = window.localStorage.getItem(ASKED);
        } catch {
          /* stockage indisponible : rien n'est proposé, la question reviendrait à chaque page */
        }
        if (proposerNotifications(receive, garde, Date.now())) setAsk(true);
      } catch {
        enCours = 0;
      }
    };
    void verifier(true);
    const revenir = () => {
      if (document.visibilityState === "visible") void verifier(false);
    };
    document.addEventListener("visibilitychange", revenir);
    window.addEventListener("online", revenir);
    return () => {
      document.removeEventListener("visibilitychange", revenir);
      window.removeEventListener("online", revenir);
      for (const h of handles) void h.then((x) => x.remove()).catch(() => undefined);
    };
  }, [tablette]);

  const later = () => {
    try {
      window.localStorage.setItem(ASKED, String(Date.now()));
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
      else {
        refus.current = true;
        setMsg(REFUSEES);
      }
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
