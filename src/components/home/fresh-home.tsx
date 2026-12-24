"use client";
import { useEffect } from "react";
import { useRouter } from "next/navigation";
import { retourTardif } from "@/lib/home/fresh";

/**
 * Accueil rouvert (audit 360°, chantier 08, tour 6) : un onglet ou l'appli laissés de côté montraient encore les tâches du
 * matin, déjà faites par un collègue. Au retour après dix minutes, la page relit ses données sans perdre la position. Rien si
 * une fenêtre est ouverte ou sans réseau.
 */
export function FreshHome() {
  const router = useRouter();
  useEffect(() => {
    let vu = Date.now();
    const revenir = () => {
      if (document.visibilityState !== "visible") return;
      if (!navigator.onLine || document.querySelector("dialog[open]") || !retourTardif(vu, Date.now())) return;
      vu = Date.now();
      router.refresh();
    };
    document.addEventListener("visibilitychange", revenir);
    window.addEventListener("focus", revenir);
    return () => {
      document.removeEventListener("visibilitychange", revenir);
      window.removeEventListener("focus", revenir);
    };
  }, [router]);
  return null;
}
