import { useSyncExternalStore } from "react";

/**
 * Jeton d'un lien reçu par e-mail, lu dans le fragment (`#jeton=…`) pour qu'il
 * n'apparaisse jamais dans les journaux du serveur web ; `?t=…` accepté si
 * `legacyQuery`. `undefined` tant que la page n'est pas affichée chez le
 * visiteur, `null` sans jeton. Le jeton reste connu après `history.replaceState`
 * (qui l'efface de la barre d'adresse) : il est gardé pour la page en cours.
 */
const kept = new Map<string, string>();

function read(legacyQuery: boolean): string | null {
  const m = /(?:^#|&)jeton=([^&]+)/.exec(window.location.hash);
  const fromUrl = m?.[1]
    ? decodeURIComponent(m[1])
    : legacyQuery
      ? new URLSearchParams(window.location.search).get("t")
      : null;
  const page = window.location.pathname;
  if (fromUrl) kept.set(page, fromUrl);
  return kept.get(page) ?? null;
}

const subscribe = (onChange: () => void) => {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
};

export function useUrlToken({ legacyQuery = false }: { legacyQuery?: boolean } = {}): string | null | undefined {
  return useSyncExternalStore(
    subscribe,
    () => read(legacyQuery),
    () => undefined,
  );
}

/** Retire le jeton de la barre d'adresse (historique, partage d'écran) sans recharger la page. */
export function hideUrlToken(): void {
  if (window.location.hash || window.location.search) history.replaceState(null, "", window.location.pathname);
}
