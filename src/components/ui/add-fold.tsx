import { Plus } from "lucide-react";
import type { ReactNode } from "react";

/** Cadre et bouton d'un formulaire rangé, aussi pour un volet préparé à l'ouverture (`LazyDetails`). */
export const addBox = "group rounded-xl border border-border bg-surface";
export const addSummary =
  "flex min-h-11 cursor-pointer list-none items-center gap-2 rounded-xl px-4 text-sm font-semibold text-accent hover:bg-surface-2";

export function AddLabel({ children }: { children: ReactNode }) {
  return (
    <>
      <Plus className="h-4 w-4 shrink-0 transition-transform group-open:rotate-45" aria-hidden />
      {children}
    </>
  );
}

/** Formulaire rangé derrière son bouton, à toutes les tailles : la page montre d'abord où l'on en est. */
export function AddFold({ label, open, children }: { label: ReactNode; open?: boolean; children: ReactNode }) {
  return (
    <details className={addBox} open={open} data-fold>
      <summary className={addSummary}>
        <AddLabel>{label}</AddLabel>
      </summary>
      <div className="border-t border-border p-4">{children}</div>
    </details>
  );
}

/** « Corriger », « Annuler »… d'une ligne, côte à côte ; celui qu'on ouvre prend toute la largeur. */
export const rowActions =
  "flex flex-wrap items-start gap-x-4 has-[details[open]]:basis-full [&>details[open]]:basis-full";
