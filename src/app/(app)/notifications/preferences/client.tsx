"use client";
import { prefId } from "@/lib/notify/pref-id";
import { GESTE_COUPURE, envoiSansCoupure, estCoupureReseau, selonPanne } from "@/lib/web/coupure-reseau";
import { useEffect, useState, useTransition } from "react";
import { showToast } from "@/components/ui/toast";
import { useClientValue } from "@/lib/react/use-client-value";
import { pushPublicKeyAction, savePushAction, togglePreferenceAction } from "../actions";
import { deviceLabel } from "@/lib/notify/device-label";
import { freshSubscription, webPushInput } from "@/lib/notify/web-push-client";
import { activateNativePush, nativePushAvailable, nativePushPermission } from "@/components/shell/app-push";
import { REFUSEES, type PermissionApp } from "@/lib/notify/app-permission";

/** Interrupteur d'un canal pour un sujet (enregistré tout de suite). */
export function PrefToggle({
  category,
  channel,
  enabled,
  label,
  short,
}: {
  category: string;
  channel: string;
  enabled: boolean;
  label: string;
  /** Nom du canal affiché à côté de la case au téléphone (à l'ordinateur, il est en tête de colonne). */
  short?: string;
}) {
  const [on, setOn] = useState(enabled);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved(false), 2500);
    return () => clearTimeout(t);
  }, [saved]);
  return (
    <label className="relative inline-flex min-h-11 min-w-8 cursor-pointer items-center gap-2 text-sm">
      <input
        type="checkbox"
        id={prefId(category, channel)}
        className="h-5 w-5 shrink-0 accent-[var(--accent)]"
        checked={on}
        disabled={pending}
        aria-label={label}
        onChange={(e) => {
          const next = e.currentTarget.checked;
          setOn(next);
          setSaved(false);
          start(async () => {
            const r = await envoiSansCoupure(togglePreferenceAction(category, channel, next), {
              status: "error",
              message: GESTE_COUPURE,
            });
            if (r.status === "error") {
              setOn(!next);
              showToast(r.message ?? "Réglage non enregistré.", "erreur");
            } else setSaved(true);
          });
        }}
      />
      {short && (
        <span aria-hidden className="text-xs font-medium text-fg @2xl:hidden">
          {short}
        </span>
      )}
      {/* Sous la case, sans déplacer la ligne. */}
      {saved && !pending && (
        <span
          role="status"
          className="absolute left-0 top-full -mt-2.5 whitespace-nowrap text-xs font-semibold text-success @2xl:left-1/2 @2xl:-translate-x-1/2"
          data-pref-saved
        >
          Enregistré
        </span>
      )}
    </label>
  );
}

type PushState = "checking" | "unsupported" | "denied" | "ready" | "on" | "native" | "app-old";

/** Activer les notifications push sur ce navigateur (service worker + abonnement Web Push). */
export function PushActivate({
  lost = [],
  registered = true,
}: {
  /** Noms des appareils retirés parce qu'ils ne répondaient plus. */ lost?: readonly string[];
  /** La personne a au moins un appareil enregistré ici. */ registered?: boolean;
}) {
  // Ce que le navigateur dit tout de suite ; l'abonnement existant se vérifie ensuite (asynchrone).
  const known = useClientValue<PushState | null>(() => {
    // Application des stores (v0.414) : notifications du téléphone par l'application elle-même, pas par le navigateur.
    if (/\bAltairApp\//.test(navigator.userAgent)) return nativePushAvailable() ? "native" : "app-old";
    if (!("serviceWorker" in navigator) || !("PushManager" in window) || !("Notification" in window))
      return "unsupported";
    return Notification.permission === "denied" ? "denied" : null;
  }, "checking");
  const [checked, setState] = useState<PushState>("checking");
  const state = known ?? checked;
  const [msg, setMsg] = useState<string | null>(null);
  const [pending, start] = useTransition();
  useEffect(() => {
    if (known !== null) return;
    navigator.serviceWorker
      .getRegistration("/")
      .then(async (reg) => setState(reg && (await reg.pushManager.getSubscription()) ? "on" : "ready"))
      .catch(() => setState("ready"));
  }, [known]);
  // Application des stores : accord ou refus du téléphone, relu au retour de ses réglages (tour 229).
  const [permission, setPermission] = useState<PermissionApp | null>(null);
  useEffect(() => {
    if (known !== "native") return;
    const lire = () => void nativePushPermission().then(setPermission);
    lire();
    document.addEventListener("visibilitychange", lire);
    return () => document.removeEventListener("visibilitychange", lire);
  }, [known]);
  const activate = () =>
    start(async () => {
      setMsg(null);
      try {
        const key = await pushPublicKeyAction();
        if (!key) {
          setMsg("Notifications push indisponibles sur ce serveur (clé de chiffrement absente).");
          return;
        }
        const perm = await Notification.requestPermission();
        if (perm !== "granted") {
          setState(perm === "denied" ? "denied" : "ready");
          setMsg("Autorisation refusée par le navigateur.");
          return;
        }
        const reg = await navigator.serviceWorker.register("/sw.js", { scope: "/" });
        await navigator.serviceWorker.ready;
        // Après un retrait, réenregistrer l'abonnement gardé par le navigateur le faisait retirer au premier envoi, sans fin.
        const kept = lost.includes(deviceLabel(navigator.userAgent)) ? null : await reg.pushManager.getSubscription();
        const sub = kept ?? (await freshSubscription(reg, key));
        const r = await savePushAction(webPushInput(sub));
        setMsg(r.message);
        if (r.status === "success") setState("on");
      } catch (e) {
        setMsg(
          estCoupureReseau(e)
            ? selonPanne(e, GESTE_COUPURE)
            : // Le navigateur donne sa raison en anglais (« Registration failed - push service error ») : la marche à suivre à la place.
              "Ce navigateur n'a pas pu activer les notifications. Rechargez la page et réessayez, hors navigation privée.",
        );
      }
    });
  // Place du bouton gardée pendant la vérification : le reste de la page ne descend pas quand il arrive.
  if (state === "checking") return <div aria-hidden className="h-10 pointer-coarse:h-11" data-push-checking />;
  return (
    <div className="space-y-2 text-sm">
      {state === "app-old" && (
        <p className="text-muted">
          Cette version de l&apos;application ne reçoit pas encore de notifications : elles arrivent avec la prochaine
          mise à jour sur l&apos;App Store et Google Play.
        </p>
      )}
      {state === "native" && (permission === "denied" || permission === "granted") && (
        <p className="text-muted" data-push-permission={permission}>
          {permission === "denied" ? REFUSEES : "Les notifications sont autorisées sur ce téléphone."}
        </p>
      )}
      {state === "native" && permission !== "denied" && (
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            start(async () => {
              setMsg(null);
              try {
                setMsg(await activateNativePush());
                setPermission(await nativePushPermission());
              } catch {
                setMsg("Activation impossible sur ce téléphone.");
              }
            })
          }
          className="inline-flex h-10 pointer-coarse:h-11 items-center justify-center rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
        >
          {pending
            ? "Activation…"
            : permission === "granted"
              ? "Réenregistrer ce téléphone"
              : "Activer sur ce téléphone"}
        </button>
      )}
      {state === "unsupported" && (
        <p className="text-muted">
          Ce navigateur ne reçoit pas de notifications push. Sur iPhone, ajoutez d&apos;abord ALTAIR à l&apos;écran
          d&apos;accueil (Partager › Sur l&apos;écran d&apos;accueil), puis ouvrez-le depuis l&apos;icône.
        </p>
      )}
      {state === "denied" && (
        <p className="text-muted">
          Les notifications sont bloquées pour ALTAIR dans ce navigateur : autorisez-les dans les réglages du site, puis
          rechargez la page.
        </p>
      )}
      {(state === "ready" || state === "on") && (
        <button
          type="button"
          onClick={activate}
          disabled={pending}
          className="inline-flex h-10 pointer-coarse:h-11 items-center justify-center rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
        >
          {pending
            ? "Activation…"
            : state === "on" && registered
              ? "Réenregistrer cet appareil"
              : "Activer sur cet appareil"}
        </button>
      )}
      {msg && (
        <p role="status" className="text-xs text-muted">
          {msg}
        </p>
      )}
    </div>
  );
}
