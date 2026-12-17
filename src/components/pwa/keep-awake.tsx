"use client";
import { useEffect } from "react";

type Sentinel = { release: () => Promise<void>; released?: boolean };
type WakeNavigator = Navigator & { wakeLock?: { request: (type: "screen") => Promise<Sentinel> } };

/**
 * Garde l'écran allumé sur les tablettes et la borne de pointage (audit APP-09) : sans lui, l'écran s'éteint selon le
 * réglage du système et il faut le rallumer avant chaque pointage ou relevé. Le navigateur relâche le verrou quand la
 * page est cachée : il est repris au retour. Sans prise en charge (navigateur ancien), rien ne se passe.
 */
export function KeepAwake() {
  useEffect(() => {
    const nav = navigator as WakeNavigator;
    if (!nav.wakeLock) return;
    let lock: Sentinel | null = null;
    let stopped = false;
    const take = () => {
      if (stopped || document.visibilityState !== "visible" || (lock && !lock.released)) return;
      nav.wakeLock
        ?.request("screen")
        .then((l) => {
          if (stopped) void l.release();
          else lock = l;
        })
        .catch(() => {});
    };
    take();
    document.addEventListener("visibilitychange", take);
    return () => {
      stopped = true;
      document.removeEventListener("visibilitychange", take);
      if (lock) void lock.release().catch(() => {});
    };
  }, []);
  return null;
}
