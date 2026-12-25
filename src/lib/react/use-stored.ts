import { useSyncExternalStore } from "react";

/**
 * Valeur gardée sur l'appareil (localStorage), lue sans « useEffect + setState » :
 * `null` côté serveur et au premier affichage, puis la valeur de l'appareil.
 * Toute écriture par `writeStored` met à jour les écrans abonnés, y compris
 * dans les autres onglets (événement `storage`). La valeur rendue est la chaîne
 * brute : la convertir avec `useMemo` pour garder un objet stable.
 */
const listeners = new Set<() => void>();

/** Abonnement brut, pour lire plusieurs clés à la fois. */
export function subscribeStored(onChange: () => void) {
  listeners.add(onChange);
  window.addEventListener("storage", onChange);
  return () => {
    listeners.delete(onChange);
    window.removeEventListener("storage", onChange);
  };
}

export function readStored(key: string): string | null {
  try {
    return localStorage.getItem(key);
  } catch {
    return null; /* stockage indisponible (navigation privée) */
  }
}

export function writeStored(key: string, value: string | null): void {
  try {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
  } catch {
    /* stockage plein ou indisponible */
  }
  notifyStored();
}

/** Prévient les écrans abonnés après une écriture faite directement dans localStorage. */
export function notifyStored(): void {
  for (const l of listeners) l();
}

export function useStored(key: string): string | null {
  return useSyncExternalStore(
    subscribeStored,
    () => readStored(key),
    () => null,
  );
}

/** Liste JSON de chaînes, vide si absente ou illisible. */
export function parseStringList(raw: string | null): string[] {
  if (!raw) return [];
  try {
    const v: unknown = JSON.parse(raw);
    return Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : [];
  } catch {
    return [];
  }
}
