"use client";
import { useEffect, useRef } from "react";

/** Liste qui vient de s'appliquer au clavier. En mémoire : la page n'est pas rechargée, seulement redessinée. */
let quittee: { nom: string; a: number } | null = null;
const DELAI_MS = 15_000;

/**
 * Changer de restaurant redessine toute la page, liste comprise : au clavier, le curseur repartait du haut (audit 360°,
 * chantier 08, tour 37). `retenir` se note au moment du choix ; la nouvelle liste reprend le curseur en s'affichant.
 */
export function useCurseurRendu(nom: string) {
  const ref = useRef<HTMLSelectElement>(null);
  useEffect(() => {
    if (quittee?.nom !== nom || Date.now() - quittee.a > DELAI_MS) return;
    // Liste masquée à cette largeur, ou personne déjà passée à autre chose : on ne prend pas la main.
    if (document.activeElement !== document.body || !ref.current?.getClientRects().length) return;
    quittee = null;
    ref.current.focus({ preventScroll: true });
  }, [nom]);
  const retenir = () => {
    // À la souris ou au doigt, rien à rendre.
    quittee = ref.current?.matches(":focus-visible") ? { nom, a: Date.now() } : null;
  };
  return { ref, retenir };
}
