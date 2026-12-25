"use client";
import { useEffect, useRef, useState, type ComponentProps, type ReactNode } from "react";

/**
 * Volet replié dont le contenu n'est préparé qu'à la première ouverture (audit 360°, chantier 10, tour 14) : une liste de
 * 200 lignes avec un formulaire « Annuler » chacune préparait 200 formulaires jamais ouverts. Une fois ouvert, le contenu
 * reste en place (la saisie en cours survit à une fermeture).
 * À utiliser depuis un composant client : ce qu'un composant serveur y mettrait partirait quand même avec la page.
 */
export function LazyDetails({
  summary,
  summaryClassName,
  summaryLabel,
  children,
  ...props
}: Omit<ComponentProps<"details">, "children" | "ref" | "onToggle"> & {
  summary: ReactNode;
  summaryClassName?: string;
  /** Nom complet pour le lecteur d'écran quand le même bouton se répète dans une liste. */
  summaryLabel?: string;
  children: () => ReactNode;
}) {
  const ref = useRef<HTMLDetailsElement>(null);
  const [opened, setOpened] = useState(false);
  // Volet touché avant que la page ne soit interactive : l'événement est déjà passé, on lit son état.
  useEffect(() => {
    if (ref.current?.open) setOpened(true);
  }, []);
  return (
    <details {...props} ref={ref} onToggle={(e) => e.currentTarget.open && setOpened(true)}>
      <summary className={summaryClassName} aria-label={summaryLabel}>
        {summary}
      </summary>
      {opened && children()}
    </details>
  );
}
