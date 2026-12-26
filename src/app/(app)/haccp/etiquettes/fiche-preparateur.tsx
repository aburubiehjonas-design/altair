"use client";
/** Étiquette à vérifier : qui a préparé. */
import { cn } from "@/components/ui/cn";
import type { FicheEtiquette, FicheProps } from "./fiche-etat";

export function PreparateurEtiquette({
  f,
  preparers,
  me,
  canManage,
}: { f: FicheEtiquette } & Pick<FicheProps, "preparers" | "me" | "canManage">) {
  const { preparer, setPreparer, allPreparers, setAllPreparers, listed } = f;
  return (
    <div>
      <p className="mb-2 text-sm font-semibold">Préparé par</p>
      <div className="flex flex-wrap gap-2" role="group" aria-label="Préparateur">
        {me && (
          <button
            type="button"
            onClick={() => setPreparer("")}
            aria-pressed={preparer === ""}
            className={cn(
              "min-h-11 rounded-full border px-4 text-sm font-semibold touch-manipulation",
              preparer === "" ? "border-accent bg-accent-soft" : "border-border bg-surface hover:bg-surface-2",
            )}
          >
            {me}
          </button>
        )}
        {listed
          .filter((p) => p.name !== me)
          .map((p) => (
            <button
              key={p.id}
              type="button"
              onClick={() => setPreparer(p.name)}
              aria-pressed={preparer === p.name}
              translate="no"
              className={cn(
                "min-h-11 rounded-full border px-4 text-sm font-semibold touch-manipulation",
                preparer === p.name ? "border-accent bg-accent-soft" : "border-border bg-surface hover:bg-surface-2",
              )}
            >
              {p.name}
            </button>
          ))}
        {!allPreparers && preparers.length > listed.length && (
          <button
            type="button"
            onClick={() => setAllPreparers(true)}
            className="min-h-11 rounded-full border border-dashed border-border px-4 text-sm text-muted hover:bg-surface-2"
          >
            Toute l&apos;équipe ({preparers.length})
          </button>
        )}
      </div>
      {!me && !preparers.length && (
        <p className="mt-1 text-xs text-warning">
          {canManage
            ? "Aucun salarié dans cet établissement : ajoutez l'équipe dans la page Personnel pour signer les étiquettes."
            : "Aucun salarié dans cet établissement : demandez à votre responsable d'ajouter l'équipe pour signer les étiquettes."}
        </p>
      )}
    </div>
  );
}
