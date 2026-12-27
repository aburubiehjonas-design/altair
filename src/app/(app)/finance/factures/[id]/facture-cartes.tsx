import Link from "next/link";
import { Download, Maximize2 } from "lucide-react";
import { ConfirmForm } from "@/components/finance/confirm-form";
import { FormPending } from "@/components/ui/form-pending";
import { Badge, Card, CardTitle, Input, Label } from "@/components/ui/primitives";
import { formatEUR } from "@/lib/finance";
import { INVOICE_STATE_LABELS } from "@/lib/services/finance/invoice-board";
import { PAYMENT_DETAIL, paymentOnItsWay } from "@/lib/services/finance/payables";
import { editAction, linkOrderAction, payStatusAction } from "./actions";
import { Line, btn, day, eur, primary, type InvoiceDetail } from "./facture-commun";

const PAY: Record<string, { label: string; tone: "success" | "warning" | "neutral" }> = {
  paid: { label: "Payée", tone: "success" },
  unpaid: { label: "À payer", tone: "warning" },
  partial: { label: "Payée en partie", tone: "warning" },
  unknown: { label: "Paiement inconnu", tone: "neutral" },
};
const CANCELLED = { label: "Annulée", tone: "neutral" } as const;

/** Le fichier de la facture, en grand, avec le plein écran et le téléchargement. */
export function InvoiceFileCard({ d }: { d: InvoiceDetail }) {
  const r = d.record;
  const file = `/finance/factures/${r.id}/fichier`;
  return (
    <Card className="min-w-0 p-2" data-section="invoice-file">
      {d.hasFile ? (
        <>
          <div className="flex justify-end gap-2 px-2 pb-2">
            <a href={file} target="_blank" rel="noopener" className={`${btn} inline-flex items-center gap-1.5`}>
              <Maximize2 className="h-4 w-4" aria-hidden />
              Plein écran
            </a>
            <a href={`${file}?dl=1`} className={`${btn} inline-flex items-center gap-1.5`}>
              <Download className="h-4 w-4" aria-hidden />
              Télécharger
            </a>
          </div>
          <iframe
            src={file}
            title={`Facture ${r.number ?? ""}`}
            className="h-[78vh] w-full rounded-lg border-0 bg-surface-2"
          />
        </>
      ) : (
        <p className="p-8 text-center text-sm text-muted">Pas de fichier pour cette facture dans Pennylane.</p>
      )}
    </Card>
  );
}

/** Montant, échéance, paiement et contrôle, avec les boutons « Payée » et « À payer ». */
export function InvoiceSummaryCard({ d, write }: { d: InvoiceDetail; write: boolean }) {
  const r = d.record;
  // Annulée dans Pennylane : « À payer » contredisait le bandeau « elle ne compte plus à payer » (C12-284).
  const pay = d.cancelled ? CANCELLED : (PAY[r.paymentStatus] ?? PAY.unknown!);
  const raw = d.rawPaymentStatus;
  const hidden = <input type="hidden" name="id" value={r.id} />;
  return (
    <Card>
      <CardTitle>Facture</CardTitle>
      <Line label="Montant TTC">{eur(r.amount)}</Line>
      <Line label="Échéance">{day(d.deadline)}</Line>
      <Line label="Paiement">
        <Badge tone={pay.tone}>{pay.label}</Badge>
      </Line>
      {d.rawPaymentStatus && (
        <Line label="État dans Pennylane">
          {/* Code brut gardé lisible : un état inconnu d'ALTAIR se voit tel quel (v0.634.10). */}
          {PAYMENT_DETAIL[d.rawPaymentStatus] ?? d.rawPaymentStatus}
        </Line>
      )}
      {d.row && (
        <Line label="Contrôle">
          <Badge tone={d.row.state === "conforme" ? "success" : d.row.state === "ecart" ? "warning" : "neutral"}>
            {INVOICE_STATE_LABELS[d.row.state]}
          </Badge>
        </Line>
      )}
      {d.row?.reason && d.row.state !== "conforme" && <p className="pt-1 text-xs text-muted">{d.row.reason}</p>}
      {write && (
        <div className="mt-3 flex flex-wrap gap-2">
          {r.paymentStatus !== "paid" && (
            <ConfirmForm
              action={payStatusAction}
              message={
                raw && paymentOnItsWay(raw)
                  ? `Un paiement est déjà en route dans Pennylane (${PAYMENT_DETAIL[raw]}). Ne marquez la facture payée que si elle l'a été autrement.`
                  : "La facture sera marquée payée dans Pennylane et sortira de « À payer »."
              }
              confirmLabel="Marquer payée"
            >
              {hidden}
              <input type="hidden" name="status" value="paid" />
              <button className={btn}>Payée</button>
            </ConfirmForm>
          )}
          {(r.paymentStatus === "paid" || d.rawPaymentStatus === "to_be_processed") && (
            <ConfirmForm
              action={payStatusAction}
              message="La facture repassera « à payer » dans Pennylane."
              confirmLabel="Remettre à payer"
            >
              {hidden}
              <input type="hidden" name="status" value="to_be_paid" />
              <button className={btn}>À payer</button>
            </ConfirmForm>
          )}
        </div>
      )}
    </Card>
  );
}

/** Commande ALTAIR retrouvée pour la facture, à relier dans Pennylane. */
export function InvoiceOrderCard({ d, write }: { d: InvoiceDetail; write: boolean }) {
  const r = d.record;
  const hidden = <input type="hidden" name="id" value={r.id} />;
  return (
    <Card data-section="invoice-order">
      <CardTitle>Commande</CardTitle>
      {d.row?.order ? (
        <>
          <Line label="Bon">
            <Link href={`/achats/commandes/${d.row.order.id}`} className="text-accent hover:underline">
              {d.row.order.number ?? "Commande"}
            </Link>
          </Line>
          <Line label="Livrée le">{day(d.row.order.date)}</Line>
          <Line label="Commandé HT">{formatEUR(d.row.order.orderedHt)}</Line>
          {d.purchaseRequestId ? (
            <p className="mt-2 text-sm font-medium text-success">Reliée dans Pennylane</p>
          ) : (
            write && (
              <ConfirmForm
                action={linkOrderAction}
                className="mt-3"
                message="Le bon de commande sera envoyé dans Pennylane et relié à cette facture."
                confirmLabel="Relier"
              >
                {hidden}
                <input type="hidden" name="order" value={d.row.order.id} />
                <button className={primary}>Relier dans Pennylane</button>
                <p className="mt-1.5 text-xs text-muted">Le bon de commande part dans Pennylane, relié à la facture.</p>
              </ConfirmForm>
            )
          )}
        </>
      ) : (
        <p className="text-sm text-muted">Aucune commande trouvée pour cette facture.</p>
      )}
    </Card>
  );
}

/** Numéro, dates et libellé, enregistrés dans Pennylane. */
export function InvoiceEditCard({ d }: { d: InvoiceDetail }) {
  const r = d.record;
  const hidden = <input type="hidden" name="id" value={r.id} />;
  return (
    <Card>
      <details>
        <summary className="cursor-pointer text-sm font-semibold text-fg">Modifier la facture</summary>
        <form action={editAction} className="mt-3 space-y-3">
          <FormPending />
          {hidden}
          <div>
            <Label htmlFor="f-number">Numéro</Label>
            <Input id="f-number" name="number" defaultValue={r.number ?? ""} required maxLength={100} />
          </div>
          <div className="grid grid-cols-2 gap-3">
            <div>
              <Label htmlFor="f-date">Date</Label>
              <Input id="f-date" name="date" type="date" defaultValue={r.date ?? ""} required />
            </div>
            <div>
              <Label htmlFor="f-deadline">Échéance</Label>
              <Input id="f-deadline" name="deadline" type="date" defaultValue={d.deadline ?? ""} />
            </div>
          </div>
          <div>
            <Label htmlFor="f-label">Libellé</Label>
            <Input id="f-label" name="label" defaultValue={r.label ?? ""} maxLength={2000} />
          </div>
          <button className={primary}>Enregistrer dans Pennylane</button>
        </form>
      </details>
    </Card>
  );
}
