import { decoder } from "@/lib/web/decoder";
import { useSyncExternalStore } from "react";

/**
 * Jeton d'un lien reçu par e-mail, lu dans le fragment (`#jeton=…`) pour qu'il
 * n'apparaisse jamais dans les journaux du serveur web ; `?t=…` accepté si
 * `legacyQuery`. `undefined` tant que la page n'est pas affichée chez le
 * visiteur, `null` sans jeton. Le jeton reste connu après `history.replaceState`
 * (qui l'efface de la barre d'adresse) : il est gardé pour la page en cours.
 *
 * `onglet` : gardé aussi 30 minutes dans l'onglet. Un téléphone recharge la page quand on va chercher un mot de passe dans
 * une autre appli, et le lien devenait « incomplet » (appli Planning, tour 40). Seulement pour choisir son mot de passe :
 * le lien ne sert qu'une fois, et l'onglet fermé l'oublie.
 */
const kept = new Map<string, string>();
export const TAB_TOKEN_MS = 30 * 60_000;
const tabKey = (page: string) => `altair:lien:${page}`;

function fromTab(page: string): string | null {
  try {
    const { jeton, at } = JSON.parse(sessionStorage.getItem(tabKey(page)) ?? "{}") as { jeton?: unknown; at?: unknown };
    const age = Date.now() - Number(at);
    if (typeof jeton === "string" && age >= 0 && age < TAB_TOKEN_MS) return jeton;
    sessionStorage.removeItem(tabKey(page));
  } catch {
    // Stockage refusé ou illisible : comme avant, le lien est à rouvrir depuis l'e-mail.
  }
  return null;
}

function toTab(page: string, jeton: string): void {
  try {
    sessionStorage.setItem(tabKey(page), JSON.stringify({ jeton, at: Date.now() }));
  } catch {
    // Stockage refusé ou plein.
  }
}

export function readUrlToken(legacyQuery: boolean, onglet: boolean): string | null {
  const m = /(?:^#|&)jeton=([^&]+)/.exec(window.location.hash);
  const fromUrl = m?.[1] ? decoder(m[1]) : legacyQuery ? new URLSearchParams(window.location.search).get("t") : null;
  const page = window.location.pathname;
  if (fromUrl) {
    if (onglet && kept.get(page) !== fromUrl) toTab(page, fromUrl);
    kept.set(page, fromUrl);
  } else if (onglet && !kept.has(page)) {
    const jeton = fromTab(page);
    if (jeton) kept.set(page, jeton);
  }
  return kept.get(page) ?? null;
}

const subscribe = (onChange: () => void) => {
  window.addEventListener("hashchange", onChange);
  return () => window.removeEventListener("hashchange", onChange);
};

export function useUrlToken({ legacyQuery = false, onglet = false }: { legacyQuery?: boolean; onglet?: boolean } = {}):
  string | null | undefined {
  return useSyncExternalStore(
    subscribe,
    () => readUrlToken(legacyQuery, onglet),
    () => undefined,
  );
}

/** Retire le jeton de la barre d'adresse (historique, partage d'écran) sans recharger la page. */
export function hideUrlToken(): void {
  if (window.location.hash || window.location.search) history.replaceState(null, "", window.location.pathname);
}
