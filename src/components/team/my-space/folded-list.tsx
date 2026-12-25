import { Children, type ReactNode } from "react";

/** Lignes visibles sans rien ouvrir. */
const VISIBLE = 6;

/**
 * Liste de Mon espace (appli Planning, tour 34) : après trois ans dans le restaurant, fiches de paie, demandes et abonnements
 * remplissaient plusieurs écrans. Les premières lignes restent affichées, les autres s'ouvrent d'un toucher ; pas de repli
 * pour en cacher une ou deux seulement.
 */
export function FoldedList({ children }: { children: ReactNode }) {
  const rows = Children.toArray(children);
  const shown = rows.length > VISIBLE + 2 ? rows.slice(0, VISIBLE) : rows;
  const older = rows.slice(shown.length);
  return (
    <>
      <ul className="divide-y divide-border">{shown}</ul>
      {older.length > 0 && (
        <details className="group border-t border-border" data-older-rows>
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between text-sm font-semibold text-fg">
            Plus anciens
            <span className="text-sm font-semibold text-muted">
              {older.length}{" "}
              <span aria-hidden className="inline-block transition-transform group-open:rotate-90">
                ›
              </span>
            </span>
          </summary>
          <ul className="divide-y divide-border">{older}</ul>
        </details>
      )}
    </>
  );
}
