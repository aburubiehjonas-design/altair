"use client";
import { usePathname, useSearchParams } from "next/navigation";
import { useEffect, useState } from "react";
import { useOuvreEnHaut } from "@/lib/web/ouvre-en-haut";

/**
 * Fine barre en haut de l'écran pendant le changement d'onglet (v0.573, « ouvrir les onglets plus vite »).
 * Remplace l'écran « Chargement… » (loading.tsx) : React garde un écran d'attente affiché au moins 300 ms, si bien
 * qu'une page prête en 30 ms s'ouvrait en 330 ms. Désormais l'ancienne page reste en place jusqu'à ce que la nouvelle
 * soit prête, et cette barre montre que le clic a été pris en compte (seulement si l'ouverture dépasse 120 ms).
 * Liens gérés par Next.js seulement (clic intercepté, `defaultPrevented`) ; un lien classique garde l'indicateur du navigateur.
 * Tour 93 des applis : la barre bleu nuit passait sur le liseré bleu nuit du haut de page, donc on ne la voyait pas. Elle a
 * maintenant un fond clair qui le recouvre, sous l'heure de l'iPhone, et l'onglet touché s'allume aussitôt (`data-ouverture`).
 */
const OUVERTURE = "data-ouverture";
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
      if (url.pathname === window.location.pathname && url.search === window.location.search) return;
      for (const x of document.querySelectorAll(`[${OUVERTURE}]`)) x.removeAttribute(OUVERTURE);
      a.setAttribute(OUVERTURE, "");
      setFrom(`${window.location.pathname}?${window.location.search.replace(/^\?/, "")}`);
    };
    document.addEventListener("click", onClick);
    return () => document.removeEventListener("click", onClick);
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
      className="nav-progress print:hidden pointer-events-none fixed inset-x-0 top-[env(safe-area-inset-top)] z-[100] h-1 bg-surface"
    >
      <div className="h-full origin-left bg-accent" />
    </div>
  );
}
