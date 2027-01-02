"use client";
import { effacerCopies } from "@/lib/pwa/effacer-copies";
import { copiesDuCompte } from "@/lib/pwa/copies-du-compte";
import { oublierOnglet } from "@/lib/web/cle-saisie";
import { useEffect, useRef, useState } from "react";
import { sansSecondes } from "@/lib/format/sans-secondes";
import { showToast } from "@/components/ui/toast";
import { usePageGardee } from "@/lib/pwa/use-page-gardee";
import { onOfflineClick } from "@/lib/pwa/lien-sans-reseau";

/** Copie du planning refaite au plus toutes les 10 minutes. */
const GARDER_MS = 10 * 60_000;
/** Planning relu à l'écran ou réseau revenu : la copie suit, sinon elle montrerait ensuite un planning plus ancien que celui déjà lu. */
const RELU_MS = 60_000;
let gardeLe = 0;

/** Demande au service worker de garder cette semaine et la suivante (dès la première connexion, puis au retour dans l'appli). */
async function garderPlanning(delai = GARDER_MS) {
  if (!("serviceWorker" in navigator) || !navigator.onLine || Date.now() - gardeLe < delai) return;
  gardeLe = Date.now();
  (await navigator.serviceWorker.ready).active?.postMessage("garder-planning");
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
 * préparé la page, écrite dans la copie (« 23/12 à 18:40:12 »), pour savoir si le planning lu est récent.
 * `proprietaire` : « compte:société », null pendant une assistance ALTAIR (rien n'est gardé sur l'ordinateur de l'équipe).
 */
export function OfflinePlanning({ savedAt, proprietaire }: { savedAt: string; proprietaire: string | null }) {
  const [offline, setOffline] = useState(false);
  // Page relue depuis (retour dans l'appli) : ce n'est plus la copie gardée sur le téléphone.
  const fromCopy = usePageGardee(savedAt);
  const dernier = useRef(savedAt);
  useEffect(() => {
    if (dernier.current === savedAt) return;
    dernier.current = savedAt;
    if (proprietaire) void garderPlanning(RELU_MS);
  }, [savedAt, proprietaire]);
  useEffect(() => {
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js", { scope: "/" }).catch(() => {});
    let pret = false;
    const update = () => {
      setOffline(!navigator.onLine);
      // Copie commencée juste avant la coupure : reprise dès le retour du réseau (tour 173).
      if (pret && navigator.onLine) void garderPlanning(RELU_MS);
    };
    const visible = () => {
      if (pret && document.visibilityState === "visible") void garderPlanning();
    };
    update();
    // Les copies d'un autre compte partent avant que les nouvelles soient rangées.
    void copiesDuCompte(proprietaire).then((autre) => {
      if (!proprietaire) return;
      pret = true;
      void garderPlanning(autre ? 0 : RELU_MS);
    });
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
  }, [proprietaire]);
  if (!offline && !fromCopy) return null;
  return (
    <p
      role="status"
      data-offline-banner
      className="mb-4 rounded-xl bg-wait-soft-2 px-4 py-2.5 text-sm font-medium text-wait-ink"
    >
      {offline ? "Hors connexion" : "Réseau trop faible"} : page enregistrée sur ce téléphone le {sansSecondes(savedAt)}
      .
    </p>
  );
}

/** Page de connexion ou appareil déconnecté : efface la copie de Mon planning gardée sur l'appareil (déconnexion, session expirée). */
export function ClearOfflineCopy({
  retour = false,
}: {
  /** Session expirée : la saisie coupée attend la même personne. */ retour?: boolean;
}) {
  useEffect(() => {
    effacerCopies();
    if (!retour) oublierOnglet();
  }, [retour]);
  return null;
}
