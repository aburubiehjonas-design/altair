/** Abandonne une lecture passé `ms`. Minuterie, parce que `AbortSignal.timeout` manque sur iOS 15 (erreur dès l'appel). */
export function signalApres(ms: number): AbortSignal {
  const stop = new AbortController();
  setTimeout(() => stop.abort(), ms);
  return stop.signal;
}

/** Appareil retiré par un responsable, ou session expirée : ce n'est pas une coupure de réseau. */
export class SessionPerdue extends Error {}

/**
 * Demande de pointage à une route d'ALTAIR. Passé `ms`, la demande est vraiment abandonnée : la suivante part sur une
 * nouvelle connexion, au lieu d'attendre derrière une demande morte (Wi-Fi sans internet, retour de veille). Une action
 * serveur ne le permet pas : le navigateur les envoie une par une et ne peut pas en abandonner une.
 */
export async function demanderJson<T>(route: string, corps: object, ms: number): Promise<T> {
  // AbortController et minuterie : AbortSignal.timeout manque sur iOS 15.
  const stop = new AbortController();
  const timer = setTimeout(() => stop.abort(), ms);
  try {
    const r = await fetch(route, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify(corps),
      cache: "no-store",
      credentials: "same-origin",
      signal: stop.signal,
    });
    // Portail Wi-Fi : une page HTML « 200 » n'est pas une réponse d'ALTAIR.
    if (!/json/.test(r.headers.get("content-type") ?? "")) throw new Error(`${route} ${r.status}`);
    if (r.status === 401 || r.status === 403) throw new SessionPerdue(String(r.status));
    if (!r.ok) throw new Error(`${route} ${r.status}`);
    return (await r.json()) as T;
  } finally {
    clearTimeout(timer);
  }
}
