import type { listInterventions } from "@/lib/services/compliance/maintenance-lecture";
import { interventionKindLabel } from "@/lib/ops/rules";
import { Money, formatEUR } from "@/lib/finance";
import { LongList } from "../administratif/long-list";
import { CancelIntervention } from "./cancel-intervention";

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
              <CancelIntervention
                id={i.id}
                name={`${interventionKindLabel(i.kind)} du ${i.performedOn.split("-").reverse().join("/")}`}
              />
            )
          )}
        </li>
      ))}
    />
  );
}
