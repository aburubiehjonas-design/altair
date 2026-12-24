"use client";
import { useEffect, useRef } from "react";
import { usePathname, useRouter, useSearchParams } from "next/navigation";
import { retourTardif } from "@/lib/home/fresh";
import { signalApres } from "@/lib/web/demande-json";

/** Le planning peut changer à tout moment : deux minutes hors de l'appli suffisent pour le relire. */
const ABSENCE_MS = 2 * 60_000;

/**
 * Mon espace rouvert (appli Planning, tour 18) : l'appli reste en mémoire sur le téléphone, et montrait encore le planning
 * lu le matin alors que le responsable l'avait changé. Au retour, la page relit ses données en gardant sa position. Rien
 * pendant une saisie, une fenêtre ouverte ou sans réponse du serveur : l'écran affiché reste lisible.
 *
 * Aussi dans l'appli Commande (tour 31). `sauf` : page à laisser telle quelle si elle contient ce sélecteur, parce qu'un
 * formulaire y garde des valeurs lues à l'ouverture : de nouvelles données autour d'anciennes quantités tromperaient.
 */
export function FreshSpace({ sauf }: { sauf?: string }) {
  const router = useRouter();
  const page = `${usePathname()}?${useSearchParams()}`;
  const vu = useRef(0);
  const saisie = useRef(false);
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
      if (enCours || !libre() || !retourTardif(vu.current, Date.now(), ABSENCE_MS)) return;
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
      document.removeEventListener("visibilitychange", go);
      window.removeEventListener("online", go);
      document.removeEventListener("input", taper, true);
      document.removeEventListener("submit", envoyer, true);
      window.removeEventListener("pointerdown", tracer, true);
    };
  }, [router, sauf]);
  return null;
}
