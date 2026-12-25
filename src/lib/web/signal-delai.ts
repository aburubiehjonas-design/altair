/**
 * Signal qui abandonne une requête après `ms`. `AbortSignal.timeout` n'existe pas avant Safari 16 : sur un iPad resté en iOS 15,
 * l'appel échouait tout de suite et ALTAIR croyait le serveur toujours en panne.
 */
export function signalDelai(ms: number): AbortSignal {
  if (typeof AbortSignal.timeout === "function") return AbortSignal.timeout(ms);
  const c = new AbortController();
  setTimeout(() => c.abort(), ms);
  return c.signal;
}
