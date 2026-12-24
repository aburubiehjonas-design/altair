import type { ReactNode } from "react";

/** Ligne qui ouvre un formulaire ou la suite d'une liste. */
export const opener = "flex min-h-11 cursor-pointer items-center text-sm font-semibold text-accent";

/** Longue liste : les premières lignes tout de suite, les suivantes derrière un seul bouton. Rien n'est retiré de la page. */
export function LongList({
  rows,
  first = 10,
  className = "",
}: {
  rows: ReactNode[];
  first?: number;
  className?: string;
}) {
  const list = `divide-y divide-border ${className}`;
  const rest = rows.slice(first);
  return (
    <>
      <ul className={list}>{rows.slice(0, first)}</ul>
      {rest.length > 0 && (
        <details className="mt-1" data-long-list>
          <summary className={opener}>Voir la suite ({rest.length})</summary>
          <ul className="divide-y divide-border">{rest}</ul>
        </details>
      )}
    </>
  );
}
