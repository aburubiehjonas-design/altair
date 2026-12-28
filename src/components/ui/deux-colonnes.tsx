import type { ReactNode } from "react";

/**
 * Deux colonnes sur grand écran, l'une sous l'autre ailleurs. `droiteDabord` : sur téléphone et tablette, la colonne de droite
 * vient en premier. Elle est alors aussi écrite en premier : remontée après coup avec `order-first`, elle poussait la page
 * sous le doigt pendant le chargement, et la touche Tab la visitait en dernier (C11-159).
 */
export function DeuxColonnes({
  droiteDabord,
  children: [gauche, droite],
}: {
  droiteDabord: boolean;
  /** La colonne de gauche, puis celle de droite. */ children: [ReactNode, ReactNode];
}) {
  const g = <div className="grid min-w-0 grid-cols-1 xl:col-start-1 xl:row-start-1">{gauche}</div>;
  const d = <div className="grid min-w-0 grid-cols-1 xl:col-start-2 xl:row-start-1">{droite}</div>;
  return (
    <div className="grid grid-cols-1 gap-6 xl:grid-cols-2">
      {droiteDabord ? d : g}
      {droiteDabord ? g : d}
    </div>
  );
}
