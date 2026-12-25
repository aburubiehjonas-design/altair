import type { listInterventions } from "@/lib/services/compliance/maintenance";
import { interventionKindLabel } from "@/lib/ops/rules";
import { Money, formatEUR } from "@/lib/finance";
import { ActionForm } from "@/components/ui/action-form";
import { Input, Label, buttonClass } from "@/components/ui/primitives";
import { LongList } from "../administratif/long-list";
import { cancelInterventionAction } from "./actions";

/** Interventions notées, sur une panne ou sur la fiche d'un équipement. Une erreur de saisie s'annule avec un motif. */
export function InterventionList({
  rows,
  costs,
  manage,
}: {
  rows: Awaited<ReturnType<typeof listInterventions>>;
  /** Montants visibles (jamais pour l'équipe de salle ou de cuisine). */
  costs: boolean;
  manage: boolean;
}) {
  return (
    <LongList
      rows={rows.map(({ i, by }) => (
        <li key={i.id} className="py-3 text-sm" data-intervention={i.cancelledAt ? "annulee" : "ok"}>
          <p className={`break-words font-medium ${i.cancelledAt ? "text-muted line-through" : ""}`}>
            {i.performedOn.split("-").reverse().join("/")} · {interventionKindLabel(i.kind)}
            {costs && i.costHt && ` · ${formatEUR(Money.of(i.costHt))} HT`}
          </p>
          <p className="break-words text-xs text-muted">
            {i.description}
            {i.provider && ` · ${i.provider}`}
            {costs && i.invoiceRef && ` · facture ${i.invoiceRef}`} · saisi par {by}
          </p>
          {i.cancelledAt ? (
            <p className="break-words text-xs text-muted">Annulée : {i.cancelReason}</p>
          ) : (
            manage && (
              <details>
                <summary
                  aria-label={`Annuler : ${interventionKindLabel(i.kind)} du ${i.performedOn.split("-").reverse().join("/")}`}
                  className="flex min-h-11 cursor-pointer items-center text-xs text-muted lg:min-h-8"
                >
                  Annuler
                </summary>
                <ActionForm
                  action={cancelInterventionAction}
                  hidden={{ id: i.id }}
                  submit="Annuler cette intervention"
                  buttonClass={buttonClass("secondary", "sm")}
                  className="max-w-sm"
                >
                  <Label htmlFor={`ci-${i.id}`} required>
                    Motif
                  </Label>
                  <Input
                    id={`ci-${i.id}`}
                    name="reason"
                    required
                    minLength={3}
                    maxLength={300}
                    placeholder="Ex. erreur de montant"
                  />
                </ActionForm>
              </details>
            )
          )}
        </li>
      ))}
    />
  );
}
