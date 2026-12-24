"use client";
import { useState } from "react";
import { Pencil } from "lucide-react";
import { useLoadedAt } from "@/components/ui/opened-since";
import { Input, Label } from "@/components/ui/primitives";
import { EditDialog } from "../ventes/edit-dialog";
import { linkButton } from "../link-button";
import { removeGoalAction, saveGoalAction } from "./actions";

/** « Fixer l'objectif » : un montant TTC, et les couverts si on veut les choisir. Tout le reste se calcule. */
export function GoalButton({
  establishmentId,
  month,
  title,
  initial,
  askHt,
  average,
}: {
  establishmentId: string;
  month: string;
  title: string;
  initial: { ttc: string; covers: string } | null;
  /** Aucune vente importée : la part de TVA est inconnue, le montant HT est demandé. */
  askHt: boolean;
  average: string | null;
}) {
  const [open, setOpen] = useState(false);
  const loadedAt = useLoadedAt(initial);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={linkButton(initial ? "secondary" : "primary")}
        data-goal-open
      >
        <Pencil className="h-4 w-4" aria-hidden />
        {initial ? "Changer l'objectif" : "Fixer l'objectif"}
      </button>
      {open && (
        <EditDialog
          title={title}
          hidden={{ establishmentId, month }}
          save={saveGoalAction}
          submit="Enregistrer l'objectif"
          loadedAt={loadedAt}
          onClose={() => setOpen(false)}
          {...(initial
            ? {
                remove: {
                  action: removeGoalAction,
                  label: "Retirer l'objectif",
                  confirm: "Retirer l'objectif de ce mois ? Les ventes ne changent pas.",
                },
              }
            : {})}
        >
          <div className="space-y-1.5">
            <Label htmlFor="goal-ttc" required>
              Ventes à faire dans le mois, TTC
            </Label>
            <Input
              id="goal-ttc"
              name="revenueTtc"
              inputMode="decimal"
              placeholder="132 000"
              defaultValue={initial?.ttc}
              required
              autoFocus
            />
          </div>
          {askHt && (
            <div className="space-y-1.5">
              <Label htmlFor="goal-ht" required>
                Le même montant hors taxes
              </Label>
              <Input id="goal-ht" name="revenueHt" inputMode="decimal" placeholder="120 000" required />
              <p className="text-xs text-muted">Demandé tant qu&apos;aucune vente importée ne donne votre TVA.</p>
            </div>
          )}
          <div className="space-y-1.5">
            <Label htmlFor="goal-covers">Couverts dans le mois (facultatif)</Label>
            <Input
              id="goal-covers"
              name="covers"
              inputMode="numeric"
              placeholder="Calculés tout seuls"
              defaultValue={initial?.covers}
            />
            <p className="text-xs text-muted">
              {average
                ? `Laissez vide : ALTAIR les calcule avec votre couvert moyen récent, ${average}.`
                : "Laissez vide si vous ne les suivez pas."}
            </p>
          </div>
        </EditDialog>
      )}
    </>
  );
}
