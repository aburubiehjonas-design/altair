"use client";
/**
 * Contenu d'un `<details>` fermé, préparé au repos du navigateur ou dès que le volet s'ouvre (audit 360°, chantier 10,
 * tour 68). Un formulaire « Modifier » par ligne partait avec la page, champs compris, sans que personne ne le voie.
 * Rien n'est retiré : au bout d'un instant tout est dans la page, pour la recherche du navigateur et pour la saisie
 * retrouvée après un rechargement (GardeSaisie rouvre le volet de son formulaire).
 * Seulement autour d'un formulaire ENTIER : des champs rangés dans un volet au milieu d'un formulaire doivent partir avec lui.
 */
import { startTransition, useEffect, useRef, useState, type ReactNode } from "react";
import { whenIdle } from "@/lib/web/au-repos";

/** Tous les volets de la page ensemble : un par un, chacun faisait recalculer l'allure de la page. */
const attente = new Set<() => void>();
let annuleRepos: (() => void) | undefined;
function auRepos(ecrire: () => void): () => void {
  attente.add(ecrire);
  annuleRepos ??= whenIdle(() => {
    annuleRepos = undefined;
    const tous = [...attente];
    attente.clear();
    startTransition(() => {
      for (const f of tous) f();
    });
  });
  return () => {
    attente.delete(ecrire);
    if (attente.size) return;
    annuleRepos?.();
    annuleRepos = undefined;
  };
}

export function DansLeVolet({
  ouvert = false,
  children,
}: {
  /** Volet ouvert d'emblée : son contenu est écrit par le serveur. */
  ouvert?: boolean;
  children: ReactNode;
}) {
  const [pret, setPret] = useState(ouvert);
  const place = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (pret) return;
    const ecrire = () => setPret(true);
    const volet = place.current?.closest("details");
    // Touché avant que la page ne soit interactive : l'événement est déjà passé.
    if (!volet || volet.open) return ecrire();
    volet.addEventListener("toggle", ecrire, { once: true });
    const annule = auRepos(ecrire);
    return () => {
      annule();
      volet.removeEventListener("toggle", ecrire);
    };
  }, [pret]);
  return pret ? children : <span ref={place} hidden data-dans-le-volet />;
}
