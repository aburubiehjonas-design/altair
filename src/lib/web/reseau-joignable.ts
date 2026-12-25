/**
 * Vrai si ALTAIR répond. À demander avant d'ouvrir un fichier : un téléchargement lancé sans réseau remplace la page par
 * l'écran d'erreur du navigateur (contre-audit CA05-02). 503 : le serveur répond, le téléchargement dira lui-même la panne.
 */
export async function reseauJoignable(delai = 8000): Promise<boolean> {
  const arret = new AbortController();
  const minuteur = setTimeout(() => arret.abort(), delai);
  try {
    const r = await fetch("/api/health", { cache: "no-store", signal: arret.signal });
    return r.ok || r.status === 503;
  } catch {
    return false;
  } finally {
    clearTimeout(minuteur);
  }
}
