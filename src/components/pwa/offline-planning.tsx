"use client";
import { CHECKLIST_DRAFT_PREFIX } from "@/lib/haccp/checklist-draft";
import { ROUND_DRAFT_PREFIX } from "@/lib/haccp/round-draft";
import { RECEPTION_DRAFT_PREFIX } from "@/lib/haccp/reception-draft";
import { clearBurstPhotos } from "@/lib/haccp/burst-photos";
import { useEffect, useState } from "react";
import { showToast } from "@/components/ui/toast";

const SANS_RESEAU = "Pas de réseau : réessayez dès le retour de la connexion.";

/** Le téléphone se dit hors ligne : on vérifie en 3 secondes (certains le disent à tort), sans jamais bloquer un lien qui marche. */
const reseauRevenu = () =>
  fetch("/api/health", { cache: "no-store", signal: AbortSignal.timeout(3000) }).then(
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

function onOfflineClick(e: MouseEvent) {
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

/** Copie du planning refaite au plus toutes les 10 minutes. */
const GARDER_MS = 10 * 60_000;
let gardeLe = 0;

/** Demande au service worker de garder cette semaine et la suivante (dès la première connexion, puis au retour dans l'appli). */
async function garderPlanning() {
  if (!("serviceWorker" in navigator) || !navigator.onLine || Date.now() - gardeLe < GARDER_MS) return;
  gardeLe = Date.now();
  (await navigator.serviceWorker.ready).active?.postMessage("garder-planning");
}

/** La page affichée vient-elle de la copie gardée ? (Wi-Fi sans internet : le téléphone se dit pourtant connecté) */
function vientDeLaCopie(): Promise<boolean> {
  const sw = "serviceWorker" in navigator ? navigator.serviceWorker.controller : null;
  if (!sw) return Promise.resolve(false);
  return new Promise((ok) => {
    const ch = new MessageChannel();
    ch.port1.onmessage = (e) => ok(e.data === true);
    sw.postMessage("copie-gardee", [ch.port2]);
  });
}

/** Se déconnecter sans réseau affichait « ALTAIR est momentanément indisponible » : on reste sur le planning, avec la raison. */
function onOfflineSubmit(e: SubmitEvent) {
  if (navigator.onLine || !(e.target instanceof HTMLFormElement) || e.target.dataset.deconnexion === undefined) return;
  e.preventDefault();
  e.stopPropagation();
  showToast("Pas de réseau : la déconnexion se fait avec une connexion.", "erreur");
}

/**
 * Mon planning sans réseau (audit RH R-16) : enregistre le service worker (qui garde les pages de /mon-planning) et
 * signale quand la page affichée est la dernière copie gardée sur le téléphone. `savedAt` : heure à laquelle le serveur a
 * préparé la page, écrite dans la copie (« 23/12 à 18:40 »), pour savoir si le planning lu est récent.
 */
export function OfflinePlanning({ savedAt }: { savedAt: string }) {
  const [offline, setOffline] = useState(false);
  const [copy, setCopy] = useState(false);
  useEffect(() => {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    const update = () => setOffline(!navigator.onLine);
    const visible = () => {
      if (document.visibilityState === "visible") void garderPlanning();
    };
    update();
    void vientDeLaCopie().then(setCopy);
    void garderPlanning();
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("online", update);
    window.addEventListener("offline", update);
    // En capture sur la fenêtre : avant Next.js et avant l'ouverture des fichiers des applications.
    window.addEventListener("click", onOfflineClick, true);
    window.addEventListener("submit", onOfflineSubmit, true);
    return () => {
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("online", update);
      window.removeEventListener("offline", update);
      window.removeEventListener("click", onOfflineClick, true);
      window.removeEventListener("submit", onOfflineSubmit, true);
    };
  }, []);
  if (!offline && !copy) return null;
  return (
    <p
      role="status"
      data-offline-banner
      className="mb-4 rounded-xl bg-wait-soft-2 px-4 py-2.5 text-sm font-medium text-wait-ink"
    >
      {offline ? "Hors connexion" : "Réseau trop faible"} : page enregistrée sur ce téléphone le {savedAt}.
    </p>
  );
}

/** Page de connexion ou appareil déconnecté : efface la copie de Mon planning gardée sur l'appareil (déconnexion, session expirée). */
export function ClearOfflineCopy() {
  useEffect(() => {
    if ("caches" in window)
      for (const k of ["altair-mon-planning-v1", "altair-mon-planning-v2"]) caches.delete(k).catch(() => {});
    // Réception HACCP commencée sur cet appareil : ne se montre pas à la personne suivante. Les relevés en attente d'envoi restent.
    try {
      for (const k of Object.keys(localStorage))
        if ([RECEPTION_DRAFT_PREFIX, ROUND_DRAFT_PREFIX, CHECKLIST_DRAFT_PREFIX].some((p) => k.startsWith(p)))
          localStorage.removeItem(k);
    } catch {
      /* stockage indisponible */
    }
    clearBurstPhotos();
  }, []);
  return null;
}
