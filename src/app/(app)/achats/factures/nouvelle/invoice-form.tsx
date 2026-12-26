"use client";
import { Plus } from "lucide-react";
import { Alert, Button } from "@/components/ui/primitives";
import { newLine } from "./facture-commun";
import { EnteteFacture } from "./facture-entete";
import { useFacture, type InvoiceFormProps } from "./facture-etat";
import { LignesFacture } from "./facture-lignes";
import { TotauxFacture } from "./facture-totaux";

export function InvoiceForm(props: InvoiceFormProps) {
  const { establishments, suppliers, items, prefill, draftKey } = props;
  const f = useFacture(props);
  const { state, action, pending, actionSubmit, supplier, setLines, head, preview, payload, draft, found } = f;

  return (
    <form data-brouillon={draftKey ? "" : undefined} action={action} onSubmit={actionSubmit} className="space-y-6">
      {found && (
        <Alert
          tone="warning"
          title={
            found.head.invoiceNumber?.trim()
              ? `Pièce commencée sur cet appareil : ${found.head.invoiceNumber.trim()}`
              : "Une pièce commencée a été retrouvée sur cet appareil"
          }
        >
          <div className="mt-2 flex flex-wrap gap-2" data-invoice-draft>
            <Button type="button" size="sm" onClick={() => f.reprendre(found)}>
              Reprendre
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={draft.drop}>
              Effacer
            </Button>
          </div>
        </Alert>
      )}
      <input type="hidden" name="payload" value={payload} />
      <datalist id="known-items">
        {items.map((i) => (
          <option key={`${i.name}|${i.unit}`} value={i.name}>
            {i.unit}
          </option>
        ))}
      </datalist>

      {prefill?.purchaseOrderId && (
        <Alert tone="info" title={`Facture de la commande ${prefill.orderNumber}`}>
          Lignes préremplies depuis la réception : corrigez-les selon la facture reçue, TVA comprise. Les quantités sont
          déjà dans le stock et ne seront pas comptées deux fois.
        </Alert>
      )}
      {prefill?.creditRequestId && (
        <Alert tone="info" title={`Avoir de la demande ${prefill.requestNumber}`}>
          Lignes préremplies depuis la demande : corrigez-les selon l&apos;avoir reçu (montants et TVA). À
          l&apos;enregistrement, la demande passe en « Avoir reçu ».
        </Alert>
      )}
      <EnteteFacture f={f} establishments={establishments} suppliers={suppliers} prefill={prefill} />

      <LignesFacture f={f} />
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={() => setLines((ls) => [...ls, newLine(ls.at(-1)?.category ?? supplier?.defaultCategory ?? "food")])}
      >
        <Plus className="h-4 w-4" /> Ajouter une ligne
      </Button>

      <div className="flex flex-wrap items-start justify-between gap-6 border-t border-border pt-4">
        <TotauxFacture preview={preview} />
        <div className="space-y-2">
          <Button type="submit" disabled={pending || !preview.ok || !suppliers.length}>
            {pending ? "Enregistrement…" : head.kind === "invoice" ? "Enregistrer la facture" : "Enregistrer l'avoir"}
          </Button>
        </div>
      </div>
      <div aria-live="polite">
        {state.status === "error" && state.message && <Alert tone="danger" title={state.message} />}
      </div>
    </form>
  );
}
