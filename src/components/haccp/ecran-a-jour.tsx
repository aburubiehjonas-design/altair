"use client";
import { useEffect, useRef } from "react";
import { usePathname, useRouter } from "next/navigation";
import { VEILLE_COOKIE, doitMettreAJour, rouverteParRetour } from "@/lib/haccp/ecran-a-jour";

/** Dernier « retour » ou « avancer » du navigateur, noté pour toutes les pages : l'accueil n'est pas monté à ce moment-là. */
let dernierRetour = -Infinity;
if (typeof window !== "undefined") window.addEventListener("popstate", () => (dernierRetour = Date.now()));

/** Met à jour l'écran resté ouvert (voir `src/lib/haccp/ecran-a-jour.ts`). Rien n'est rechargé : ce qui est ouvert le reste. */
export function EcranAJour() {
  const path = usePathname();
  const router = useRouter();
  const saisie = useRef(false);
  const geste = useRef(0);
  const fait = useRef(0);
  const enCours = useRef(false);
  const gardee = useRef(false);

  // Page ouverte à l'instant : ses chiffres sont justes, sauf rouverte par « retour ».
  useEffect(() => {
    fait.current = Date.now();
    saisie.current = false;
    gardee.current = rouverteParRetour(dernierRetour, Date.now());
  }, [path]);

  useEffect(() => {
    const noter = () => {
      geste.current = Date.now();
    };
    const taper = () => {
      saisie.current = true;
    };
    const envoyer = () => {
      saisie.current = false;
    };
    const verifier = async (retour: boolean) => {
      const etat = () => ({
        path,
        visible: document.visibilityState === "visible",
        enLigne: navigator.onLine,
        occupe: saisie.current || !!document.querySelector("dialog[open]"),
        dernierGeste: geste.current,
        derniereMiseAJour: fait.current,
        retour,
        gardee: gardee.current,
      });
      if (enCours.current || !doitMettreAJour(etat(), Date.now())) return;
      enCours.current = true;
      try {
        // Un « retour » est un geste de la personne, pas une veille.
        if (!gardee.current) document.cookie = `${VEILLE_COOKIE}=1; path=/; max-age=15; samesite=lax`;
        // Le serveur doit répondre : sans réseau, Next remplacerait la page par un chargement complet.
        const r = await fetch("/api/session", { cache: "no-store" });
        if (r.ok && doitMettreAJour(etat(), Date.now())) {
          fait.current = Date.now();
          gardee.current = false;
          router.refresh();
        }
      } catch {
        // Hors réseau : prochain essai dans une demi-minute.
      } finally {
        enCours.current = false;
      }
    };
    if (gardee.current) void verifier(true);
    const minuterie = setInterval(() => void verifier(false), 30_000);
    const visible = () => void verifier(true);
    document.addEventListener("visibilitychange", visible);
    window.addEventListener("pointerdown", noter, true);
    window.addEventListener("keydown", noter, true);
    document.addEventListener("input", taper, true);
    document.addEventListener("submit", envoyer, true);
    return () => {
      clearInterval(minuterie);
      document.removeEventListener("visibilitychange", visible);
      window.removeEventListener("pointerdown", noter, true);
      window.removeEventListener("keydown", noter, true);
      document.removeEventListener("input", taper, true);
      document.removeEventListener("submit", envoyer, true);
    };
  }, [path, router]);
  return null;
}
