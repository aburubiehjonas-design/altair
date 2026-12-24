"use client";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useRef } from "react";
import { replis } from "@/lib/web/replis";

/**
 * Bouton « retour » : les replis ouverts (« Voir la suite », « Voir les autres »…) se rouvrent, et la page revient à
 * l'endroit du clic. Avant, on ouvrait la 40e ligne d'une liste, on revenait, et la liste était repliée. En mémoire
 * seulement, comme les mots cherchés (KeepSearch).
 */
export function KeepFolds() {
  const path = usePathname();
  const query = useSearchParams().toString();
  const affichee = useRef("");
  useEffect(() => {
    affichee.current = path + (query ? `?${query}` : "");
  }, [path, query]);
  // Lien vers un endroit précis (« #… ») rangé dans une partie repliée : elle s'ouvre, sinon on arrivait devant rien.
  useEffect(() => {
    const cible = document.getElementById(window.location.hash.slice(1));
    const ferme = cible?.closest<HTMLDetailsElement>("main details:not([open])");
    if (!cible || !ferme || cible.checkVisibility?.()) return;
    for (let d: HTMLDetailsElement | null | undefined = ferme; d; d = d.parentElement?.closest("details"))
      d.open = true;
    cible.scrollIntoView({ block: "start" });
  }, [path, query]);
  useEffect(() => {
    const ici = () => {
      const q = new URLSearchParams(location.search).toString();
      return location.pathname + (q ? `?${q}` : "");
    };
    const pages = new Map<string, { y: number; ouverts: string[] }>();
    let minuteur: ReturnType<typeof setTimeout>;
    const onClick = (e: MouseEvent) => {
      clearTimeout(minuteur);
      if (!(e.target instanceof Element) || !e.target.closest("a[href]")) return;
      const ouverts = [...replis()].filter(([, d]) => d.open).map(([nom]) => nom);
      if (ouverts.length) pages.set(ici(), { y: window.scrollY, ouverts });
      else pages.delete(ici());
    };
    const onPop = () => {
      clearTimeout(minuteur);
      const page = ici();
      const note = pages.get(page);
      if (!note) return;
      // La page arrive parfois après l'adresse : essais pendant 3 secondes, puis on n'y touche plus.
      const essai = (reste: number) => {
        const la = affichee.current === page ? replis() : new Map<string, HTMLDetailsElement>();
        const trouves = note.ouverts.map((n) => la.get(n)).filter((d) => d !== undefined);
        if (!trouves.length) {
          if (reste) minuteur = setTimeout(() => essai(reste - 1), 100);
          return;
        }
        const fermes = trouves.filter((d) => !d.open);
        for (const d of fermes) d.open = true;
        if (fermes.length)
          minuteur = setTimeout(() => window.scrollTo({ top: note.y, behavior: "instant" as ScrollBehavior }), 60);
      };
      minuteur = setTimeout(() => essai(30), 0);
    };
    document.addEventListener("click", onClick, true);
    window.addEventListener("popstate", onPop);
    return () => {
      clearTimeout(minuteur);
      document.removeEventListener("click", onClick, true);
      window.removeEventListener("popstate", onPop);
    };
  }, []);
  return null;
}
