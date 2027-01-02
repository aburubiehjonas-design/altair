"use client";
import { useEffect, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { retourTardif } from "@/lib/home/fresh";
import { usePageGardee } from "@/lib/pwa/use-page-gardee";
import { signalApres } from "@/lib/web/demande-json";

/** Le planning peut changer à tout moment : deux minutes hors de l'appli suffisent pour le relire. */
const ABSENCE_MS = 2 * 60_000;
/** Copie gardée affichée : nouvel essai toutes les 15 secondes, tant que l'écran est visible. */
const COPIE_MS = 15_000;
/** Écran qui reste allumé : relu toutes les cinq minutes, si personne n'y touche depuis une minute. */
const ALLUME_MS = 5 * 60_000;
const CALME_MS = 60_000;

/**
 * Mon espace rouvert (appli Planning, tour 18) : l'appli reste en mémoire sur le téléphone, et montrait encore le planning
 * lu le matin alors que le responsable l'avait changé. Au retour, la page relit ses données en gardant sa position. Rien
 * pendant une saisie, une fenêtre ouverte ou sans réponse du serveur : l'écran affiché reste lisible.
 *
 * Aussi dans l'appli Commande (tour 31). `sauf` : page à laisser telle quelle si elle contient ce sélecteur, parce qu'un
 * formulaire y garde des valeurs lues à l'ouverture : de nouvelles données autour d'anciennes quantités tromperaient.
 *
 * `allume` (tour 261) : l'iPad ou le grand écran posé en cuisine ne quitte jamais l'appli, donc n'y revient jamais. Il montrait
 * jusqu'à minuit le planning lu le matin.
 */
export function FreshSpace({
  sauf,
  copie,
  allume = false,
}: {
  allume?: boolean;
  sauf?: string;
  /** Heure de préparation de la page : si elle vient de la copie gardée, elle est relue dès que le réseau répond. */ copie?: string;
}) {
  const router = useRouter();
  const page = `${usePathname()}?${useSearchParams()}`;
  const vu = useRef(0);
  const saisie = useRef(false);
  const geste = useRef(0);
  const gardee = usePageGardee(copie ?? "") && copie !== undefined;
  useEffect(() => {
    vu.current = Date.now();
    saisie.current = false;
  }, [page]);
  useEffect(() => {
    let enCours = false;
    const libre = () =>
      document.visibilityState === "visible" &&
      navigator.onLine &&
      !saisie.current &&
      !document.querySelector("dialog[open]") &&
      !(sauf && document.querySelector(sauf));
    const revenir = async () => {
      if (enCours || !libre() || !(gardee || retourTardif(vu.current, Date.now(), ABSENCE_MS))) return;
      enCours = true;
      try {
        // Wi-Fi sans internet : sans ce contrôle, Next remplacerait la page par un chargement complet.
        const r = await fetch("/api/session", { cache: "no-store", signal: signalApres(5000) });
        if (r.ok && libre()) {
          vu.current = Date.now();
          router.refresh();
        }
      } catch {
        // Hors réseau : prochain retour dans l'appli.
      } finally {
        enCours = false;
      }
    };
    const taper = () => {
      saisie.current = true;
    };
    const envoyer = () => {
      saisie.current = false;
    };
    const go = () => void revenir();
    // Copie gardée à l'écran (tour 173) : sur un Wi-Fi sans internet, aucun signal n'annonce le retour du réseau.
    const relire = gardee ? setInterval(go, COPIE_MS) : undefined;
    const noter = () => {
      geste.current = Date.now();
    };
    const veiller = allume
      ? setInterval(() => {
          if (Date.now() - vu.current >= ALLUME_MS && Date.now() - geste.current >= CALME_MS) go();
        }, CALME_MS)
      : undefined;
    window.addEventListener("pointerdown", noter, true);
    window.addEventListener("keydown", noter, true);
    document.addEventListener("visibilitychange", go);
    window.addEventListener("online", go);
    document.addEventListener("input", taper, true);
    document.addEventListener("submit", envoyer, true);
    // Signature au doigt : aucun champ ne change pendant le tracé.
    const tracer = (e: PointerEvent) => {
      if (e.target instanceof HTMLCanvasElement) taper();
    };
    window.addEventListener("pointerdown", tracer, true);
    return () => {
      clearInterval(relire);
      clearInterval(veiller);
      window.removeEventListener("pointerdown", noter, true);
      window.removeEventListener("keydown", noter, true);
      document.removeEventListener("visibilitychange", go);
      window.removeEventListener("online", go);
      document.removeEventListener("input", taper, true);
      document.removeEventListener("submit", envoyer, true);
      window.removeEventListener("pointerdown", tracer, true);
    };
  }, [router, sauf, gardee, allume]);
  return null;
}
