"use client";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useOuvreEnHaut } from "@/lib/web/ouvre-en-haut";

/**
 * Fine barre en haut de l'écran pendant le changement d'onglet (v0.573, « ouvrir les onglets plus vite »).
 * Remplace l'écran « Chargement… » (loading.tsx) : React garde un écran d'attente affiché au moins 300 ms, si bien
 * qu'une page prête en 30 ms s'ouvrait en 330 ms. Désormais l'ancienne page reste en place jusqu'à ce que la nouvelle
 * soit prête, et cette barre montre que le clic a été pris en compte (seulement si l'ouverture dépasse 120 ms).
 * Liens gérés par Next.js (clic intercepté, `defaultPrevented`) et formulaires de recherche ; un lien classique garde
 * l'indicateur du navigateur.
 * Tour 93 des applis : la barre bleu nuit passait sur le liseré bleu nuit du haut de page, donc on ne la voyait pas. Elle a
 * maintenant un fond clair qui le recouvre, sous l'heure de l'iPhone, et l'onglet touché s'allume aussitôt (`data-ouverture`).
 */
const OUVERTURE = "data-ouverture";
/** Formulaire qui rend un fichier : la page reste en place, la barre n'aurait pas de fin. */
const FICHIER = /\/(?:pdf|export|fichier|csv)(?:\/|$)/;
export function NavProgress() {
  useOuvreEnHaut();
  const path = usePathname();
  const query = useSearchParams().toString();
  const here = `${path}?${query}`;
  // Adresse au moment du clic : la barre s'efface d'elle-même dès que l'adresse change (aucun état à remettre à zéro).
  const [from, setFrom] = useState<string | null>(null);
  const pending = from === here;
  useEffect(() => {
    const onClick = (e: MouseEvent) => {
      if (!e.defaultPrevented || e.button !== 0 || e.metaKey || e.ctrlKey || e.shiftKey || e.altKey) return;
      const a = (e.target as Element | null)?.closest?.("a[href]");
      if (!(a instanceof HTMLAnchorElement) || (a.target && a.target !== "_self") || a.hasAttribute("download")) return;
      // Ouvre l'aide par-dessus la page : l'adresse ne change pas.
      if (a.dataset.helpTrigger && document.querySelector("[data-help-ready]")) return;
      const url = new URL(a.href, window.location.href);
      if (url.origin !== window.location.origin) return;
      // Page déjà affichée : un autre onglet touché juste avant est abandonné, sa barre aussi (tour 98 des applis).
      if (url.pathname === window.location.pathname && url.search === window.location.search) return setFrom(null);
      for (const x of document.querySelectorAll(`[${OUVERTURE}]`)) x.removeAttribute(OUVERTURE);
      a.setAttribute(OUVERTURE, "");
      setFrom(`${window.location.pathname}?${window.location.search.replace(/^\?/, "")}`);
    };
    // « Rechercher », « Filtrer », une période ou un restaurant choisi dans une liste : la page entière est redemandée. Une
    // appli des stores n'a pas l'indicateur du navigateur, le toucher semblait sans effet (tour 95 des applis).
    const onSubmit = (e: SubmitEvent) => {
      const f = e.target;
      if (e.defaultPrevented || !(f instanceof HTMLFormElement) || f.method !== "get") return;
      if (f.target && f.target !== "_self") return;
      const url = new URL(f.getAttribute("action") || window.location.href, window.location.href);
      if (url.origin !== window.location.origin || FICHIER.test(url.pathname)) return;
      setFrom(`${window.location.pathname}?${window.location.search.replace(/^\?/, "")}`);
    };
    // Page rendue telle quelle par le bouton retour : sans la barre de la recherche qui l'avait quittée.
    const onShow = (e: PageTransitionEvent) => e.persisted && setFrom(null);
    document.addEventListener("click", onClick);
    document.addEventListener("submit", onSubmit);
    window.addEventListener("pageshow", onShow);
    return () => {
      document.removeEventListener("click", onClick);
      document.removeEventListener("submit", onSubmit);
      window.removeEventListener("pageshow", onShow);
    };
  }, []);
  // Filet : un lien intercepté qui ne change finalement pas d'adresse ne laisse pas la barre affichée.
  useEffect(() => {
    if (!pending) return;
    const t = window.setTimeout(() => setFrom(null), 15000);
    return () => {
      window.clearTimeout(t);
      for (const x of document.querySelectorAll(`[${OUVERTURE}]`)) x.removeAttribute(OUVERTURE);
    };
  }, [pending]);
  if (!pending) return null;
  return (
    <div
      role="progressbar"
      aria-label="Ouverture de la page"
      data-nav-progress
      className="nav-progress print:hidden pointer-events-none fixed inset-x-0 top-[var(--encoche-haut,env(safe-area-inset-top))] z-[100] h-1 bg-surface"
    >
      <div className="h-full origin-left bg-accent" />
    </div>
  );
}
