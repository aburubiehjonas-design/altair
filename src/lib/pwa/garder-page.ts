/** Même nom que `MY_CACHE` dans public/sw.js (un test l'impose). */
export const CACHE_HORS_LIGNE = "altair-mon-planning-v2";

/** Fichiers de l'application cités par une page (même lecture que `filesOf` dans public/sw.js). */
export function fichiersDe(html: string): string[] {
  const out = new Set<string>();
  for (const [m] of html.matchAll(/(?:\/_next\/)?static\/(?:chunks|css|media)\/[\w./~-]+\.(?:js|css|woff2)/g))
    out.add(m.startsWith("/_next/") ? m : `/_next/${m}`);
  return [...out];
}

/**
 * Garde une page et ses fichiers pour l'ouvrir sans réseau, là où le service worker la cherche. À réserver aux adresses
 * qu'il sait rendre hors connexion (`keptOffline` dans public/sw.js). Un échec est sans effet : la copie est un confort.
 */
export async function garderPage(path: string): Promise<boolean> {
  try {
    if (!("caches" in window) || !("serviceWorker" in navigator) || !navigator.onLine) return false;
    await navigator.serviceWorker.ready;
    const res = await fetch(path, { credentials: "same-origin", headers: { Accept: "text/html" } });
    // Session expirée ou page déplacée : rien à garder sous cette adresse.
    if (!res.ok || res.redirected) return false;
    const html = await res.text();
    const headers = new Headers(res.headers);
    for (const h of ["content-encoding", "content-length", "vary"]) headers.delete(h);
    const c = await caches.open(CACHE_HORS_LIGNE);
    await c.put(path, new Response(html, { status: 200, headers }));
    for (const f of fichiersDe(html)) if (!(await c.match(f))) await c.add(f).catch(() => {});
    return true;
  } catch {
    return false;
  }
}
