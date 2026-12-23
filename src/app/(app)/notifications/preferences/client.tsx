"use client";
import { GESTE_COUPURE, envoiSansCoupure, estCoupureReseau } from "@/lib/web/coupure-reseau";
import { useEffect, useState, useTransition } from "react";
import { useClientValue } from "@/lib/react/use-client-value";
import { pushPublicKeyAction, savePushAction, togglePreferenceAction } from "../actions";
import { activateNativePush, nativePushAvailable } from "@/components/shell/app-push";

/** Interrupteur d'un canal pour un sujet (enregistré tout de suite). */
export function PrefToggle({
  category,
  channel,
  enabled,
  label,
}: {
  category: string;
  channel: string;
  enabled: boolean;
  label: string;
}) {
  const [on, setOn] = useState(enabled);
  const [err, setErr] = useState<string | null>(null);
  const [saved, setSaved] = useState(false);
  const [pending, start] = useTransition();
  useEffect(() => {
    if (!saved) return;
    const t = setTimeout(() => setSaved(false), 2500);
    return () => clearTimeout(t);
  }, [saved]);
  return (
    <label className="inline-flex cursor-pointer items-center gap-2 text-sm">
      <input
        type="checkbox"
        className="h-4 w-4 accent-[var(--accent)]"
        checked={on}
        disabled={pending}
        aria-label={label}
        onChange={(e) => {
          const next = e.currentTarget.checked;
          setOn(next);
          setErr(null);
          setSaved(false);
          start(async () => {
            const r = await envoiSansCoupure(togglePreferenceAction(category, channel, next), {
              status: "error",
              message: GESTE_COUPURE,
            });
            if (r.status === "error") {
              setOn(!next);
              setErr(r.message);
            } else setSaved(true);
          });
        }}
      />
      {pending && <span className="text-xs text-muted">Enregistrement…</span>}
      {saved && !pending && (
        <span role="status" className="text-xs font-semibold text-success" data-pref-saved>
          Enregistré
        </span>
      )}
      {err && (
        <span role="alert" className="text-xs text-danger">
          {err}
        </span>
      )}
    </label>
  );
}

function b64ToBytes(b64: string) {
  const s = atob((b64 + "=".repeat((4 - (b64.length % 4)) % 4)).replace(/-/g, "+").replace(/_/g, "/"));
  return Uint8Array.from(s, (c) => c.charCodeAt(0));
}
function deviceLabel() {
  const ua = navigator.userAgent;
  const b = /Edg\//.test(ua)
    ? "Edge"
    : /Firefox\//.test(ua)
      ? "Firefox"
      : /Chrome\//.test(ua)
        ? "Chrome"
        : /Safari\//.test(ua)
          ? "Safari"
          : "Navigateur";
  const o = /Android/.test(ua)
    ? "Android"
    : /iPhone|iPad/.test(ua)
      ? "iPhone/iPad"
      : /Mac OS X/.test(ua)
        ? "Mac"
        : /Windows/.test(ua)
          ? "Windows"
          : /Linux/.test(ua)
            ? "Linux"
            : "appareil";
  return `${b} sur ${o}`;
}

type PushState = "checking" | "unsupported" | "denied" | "ready" | "on" | "native" | "app-old";

/** Activer les notifications push sur ce navigateur (service worker + abonnement Web Push). */
export function PushActivate() {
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
        const sub =
          (await reg.pushManager.getSubscription()) ??
          (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: b64ToBytes(key) }));
        const j = sub.toJSON() as { endpoint: string; keys: { p256dh: string; auth: string } };
        const r = await savePushAction({ endpoint: j.endpoint, keys: j.keys, label: deviceLabel() });
        setMsg(r.message);
        if (r.status === "success") setState("on");
      } catch (e) {
        setMsg(
          estCoupureReseau(e) ? GESTE_COUPURE : `Activation impossible : ${(e as Error).message ?? "erreur inconnue"}.`,
        );
      }
    });
  if (state === "checking") return null;
  return (
    <div className="space-y-2 text-sm">
      {state === "app-old" && (
        <p className="text-muted">
          Cette version de l&apos;application ne reçoit pas encore de notifications : elles arrivent avec la prochaine
          mise à jour sur l&apos;App Store et Google Play.
        </p>
      )}
      {state === "native" && (
        <button
          type="button"
          disabled={pending}
          onClick={() =>
            start(async () => {
              setMsg(null);
              try {
                setMsg(await activateNativePush());
              } catch {
                setMsg("Activation impossible sur ce téléphone.");
              }
            })
          }
          className="inline-flex h-10 items-center justify-center rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
        >
          {pending ? "Activation…" : "Activer sur ce téléphone"}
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
          className="inline-flex h-10 items-center justify-center rounded-btn bg-accent px-4 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50 disabled:shadow-none"
        >
          {pending ? "Activation…" : state === "on" ? "Réenregistrer cet appareil" : "Activer sur cet appareil"}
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
