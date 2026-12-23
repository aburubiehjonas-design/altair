/** Appareil retiré par un responsable, ou session expirée : ce n'est pas une coupure de réseau. */
export class AppareilRetire extends Error {}

/**
 * Demande de la borne à ALTAIR (route /tablette/borne). Passé `ms`, la demande est vraiment abandonnée : la suivante part
 * sur une nouvelle connexion, au lieu d'attendre derrière une demande morte (Wi-Fi sans internet, retour de veille).
 */
export async function demanderBorne<T>(demande: string, donnees: object, ms: number): Promise<T> {
  // AbortController et minuterie : AbortSignal.timeout manque sur iOS 15.
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), ms);
  try {
    const r = await fetch("/tablette/borne", {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ demande, ...donnees }),
      cache: "no-store",
      credentials: "same-origin",
      signal: stop.signal,
    });
    // Portail Wi-Fi : une page HTML « 200 » n'est pas une réponse d'ALTAIR.
    if (!/json/.test(r.headers.get("content-type") ?? "")) throw new Error(`borne ${r.status}`);
    if (r.status === 401 || r.status === 403) throw new AppareilRetire(String(r.status));
    if (!r.ok) throw new Error(`borne ${r.status}`);
    return (await r.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}
