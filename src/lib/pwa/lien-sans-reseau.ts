import { showToast } from "@/components/ui/toast";
import { signalApres } from "@/lib/web/demande-json";

const SANS_RESEAU = "Pas de réseau : réessayez dès le retour de la connexion.";

/** Le téléphone se dit hors ligne : on vérifie en 3 secondes (certains le disent à tort), sans jamais bloquer un lien qui marche. */
const reseauRevenu = () =>
  fetch("/api/health", { cache: "no-store", signal: signalApres(3000) }).then(
    (r) => r.ok,
    () => false,
  );

/**
 * Sans réseau, toucher un onglet quittait le planning gardé pour l'écran d'erreur du navigateur (audit appli Planning du
 * 23/12) : le lien est retenu, l'écran reste en place et un message le dit. Une semaine gardée sur le téléphone s'ouvre.
 */
async function ouvrirSansReseau(url: URL) {
  const kept = "caches" in window ? await caches.match(url.pathname + url.search).catch(() => undefined) : undefined;
  if (kept || (await reseauRevenu())) window.location.assign(url.href);
  else showToast(SANS_RESEAU, "erreur");
}

/** À poser en capture sur la fenêtre : avant Next.js et avant l'ouverture des fichiers des applications. */
export function onOfflineClick(e: MouseEvent) {
  if (navigator.onLine || e.button !== 0) return;
  const a = (e.target as Element | null)?.closest?.("a[href]");
  if (!(a instanceof HTMLAnchorElement)) return;
  const url = new URL(a.href, window.location.href);
  if (url.origin !== window.location.origin) return;
  // Ancre de la page affichée (« Moi › Mot de passe ») : aucun réseau nécessaire.
  if (url.hash && url.pathname === window.location.pathname && url.search === window.location.search) return;
  e.preventDefault();
  e.stopPropagation();
  void ouvrirSansReseau(url);
}
