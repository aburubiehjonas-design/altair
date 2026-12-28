"use client";
import { ActionForm } from "@/components/ui/action-form";
import { LazyDetails } from "@/components/ui/lazy-details";
import { Input, Label, buttonClass } from "@/components/ui/primitives";
import { cancelInterventionAction } from "./actions";

/** « Annuler » une intervention, avec son motif. Préparé à l'ouverture : une fiche en liste jusqu'à cent (C06-300). */
export function CancelIntervention({ id, name }: { id: string; name: string }) {
  return (
    <LazyDetails
      summary="Annuler"
      summaryLabel={`Annuler : ${name}`}
      summaryClassName="flex min-h-11 cursor-pointer items-center text-xs text-muted lg:min-h-8"
    >
      {() => (
        <ActionForm
          action={cancelInterventionAction}
          hidden={{ id }}
          submit="Annuler cette intervention"
          quoi={name}
          buttonClass={buttonClass("secondary", "sm")}
          className="max-w-sm"
        >
          <Label htmlFor={`ci-${id}`} required>
            Motif
          </Label>
          <Input
            id={`ci-${id}`}
            name="reason"
            required
            minLength={3}
            maxLength={300}
            placeholder="Ex. erreur de montant"
          />
        </ActionForm>
      )}
    </LazyDetails>
  );
}
