"use client";
/**
 * Commandes d'une ligne, écrites quand la ligne approche de l'écran (audit 360°, chantier 10, tour 62). Pour le remplissage
 * automatique, Chrome relit chaque champ de la page à chaque formulaire ajouté : 900 listes déroulantes figeaient le téléphone
 * plusieurs secondes, sans que rien ne le montre dans les mesures habituelles.
 * `className` réserve la place. Une fois écrites, les commandes restent : un choix en cours n'est jamais perdu.
 */
import { startTransition, useEffect, useRef, useState, type ReactNode } from "react";

/** Un écran d'avance environ : les commandes sont là avant la ligne. */
const AVANCE = "800px 0px";
const arrivees = new WeakMap<Element, () => void>();
let vue: IntersectionObserver | undefined;

function observer(): IntersectionObserver {
  return (vue ??= new IntersectionObserver(
    (entrees) => {
      const proches = entrees.filter((e) => e.isIntersecting);
      if (!proches.length) return;
      startTransition(() => {
        for (const { target } of proches) arrivees.get(target)?.();
      });
    },
    { rootMargin: AVANCE },
  ));
}

export function PresDeLecran({
  children,
  className,
  deja = false,
}: {
  children: ReactNode;
  className: string;
  /** Écrit tout de suite : premières lignes, déjà dans la page du serveur. */
  deja?: boolean;
}) {
  const [proche, setProche] = useState(deja);
  const ref = useRef<HTMLSpanElement>(null);
  useEffect(() => {
    if (proche || !ref.current) return;
    // Une ligne hors écran n'est pas dessinée (content-visibility) : on suit la ligne, pas ce qu'elle contient.
    const ligne = ref.current.closest("tr, li") ?? ref.current;
    const o = observer();
    arrivees.set(ligne, () => setProche(true));
    o.observe(ligne);
    return () => {
      o.unobserve(ligne);
      arrivees.delete(ligne);
    };
  }, [proche]);
  return proche ? children : <span ref={ref} aria-hidden className={`block ${className}`} />;
}
