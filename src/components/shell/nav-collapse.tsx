"use client";
import { ChevronsLeft } from "lucide-react";
import { useState } from "react";
import { useClientValue } from "@/lib/react/use-client-value";

/** Replie le menu latéral en rail d'icônes (ordinateur) pour laisser toute la largeur au contenu ; le choix est mémorisé sur l'appareil. */
export function NavCollapse() {
  const initial = useClientValue(() => document.documentElement.dataset.nav === "rail", false);
  const [chosen, setRail] = useState<boolean | null>(null);
  const rail = chosen ?? initial;
  const toggle = () => {
    const next = !rail;
    const root = document.documentElement;
    root.dataset.navAnime = "";
    window.setTimeout(() => delete root.dataset.navAnime, 300);
    if (next) root.dataset.nav = "rail";
    else delete root.dataset.nav;
    try {
      localStorage.setItem("altair-nav", next ? "rail" : "large");
    } catch {
      /* stockage indisponible : choix non mémorisé */
    }
    setRail(next);
  };
  return (
    <button
      type="button"
      onClick={toggle}
      aria-pressed={rail}
      title={rail ? "Déplier le menu" : "Replier le menu"}
      aria-label={rail ? "Déplier le menu" : "Replier le menu"}
      className="nav-collapse hidden h-8 w-8 shrink-0 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-fg lg:grid"
    >
      <ChevronsLeft className="h-4 w-4 transition-transform duration-200" aria-hidden />
    </button>
  );
}
