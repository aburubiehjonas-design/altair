/** Demande d'avoir : avoirs reçus et actions de suivi. */
import { FormPending } from "@/components/ui/form-pending";
import Link from "next/link";
import { Mail } from "lucide-react";
import { type CreditStatus } from "@/lib/services/finance/credit-requests-commun";
import { Money, formatEUR } from "@/lib/finance";
import { Alert, Button, Card, CardTitle } from "@/components/ui/primitives";
import { CancelReceiptForm, CloseCreditForm, CreditReceiptForm, WaiveRemainderForm } from "../credit-forms";
import { emailCreditAction, markCreditSentAction } from "../actions";
import { todayParis } from "@/lib/web/scope";
import { day, type Demande } from "./demande-commun";

type Droits = { canManage: boolean; canApprove: boolean; central: boolean };

export function SuiviDemande({
  id,
  data,
  status,
  open,
  sendable,
  ...droits
}: { id: string; data: Demande; status: CreditStatus; open: boolean; sendable: boolean } & Droits) {
  const { req: r, receipts } = data;
  const doubles = receipts.filter((x) => x.alsoOn.length);
  const { canManage, central } = droits;
  return (
    <Card>
      <CardTitle>Suivi</CardTitle>
      <div className="space-y-3 text-sm">
        <p className="text-muted">
          Créée le {day(r.requestDate)}
          {r.sentAt ? ` · envoyée le ${day(todayParis(r.sentAt))}` : ""}
          {!sendable && open ? " · aucun e-mail sur la fiche fournisseur" : ""}.
        </p>
        {/* Aussi sur une demande soldée : un montant mal tapé la soldait pour de bon, sans moyen de le corriger (CMD-316). */}
        {receipts.length > 0 && (
          <AvoirsRecus receipts={receipts} central={central} retirable={(open || status === "accepted") && canManage} />
        )}
        {doubles.length > 0 && <MemeNumero doubles={doubles} />}
        {open && canManage && <ActionsDemande id={id} data={data} status={status} sendable={sendable} {...droits} />}
        {!canManage && open && <p className="text-muted">Lecture seule.</p>}
      </div>
    </Card>
  );
}

function AvoirsRecus({
  receipts,
  central,
  retirable,
}: {
  receipts: Demande["receipts"];
  central: boolean;
  retirable: boolean;
}) {
  return (
    <ul className="space-y-1.5" data-credit-receipts>
      {receipts.map((x) => (
        <li key={x.id} className={x.cancelledAt ? "text-muted line-through" : ""}>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <span>
              Avoir{" "}
              {central && x.purchaseInvoiceId ? (
                <Link
                  href={`/achats/factures/${x.purchaseInvoiceId}`}
                  className="font-medium text-accent hover:underline"
                >
                  n° {x.number}
                </Link>
              ) : (
                <b>n° {x.number}</b>
              )}{" "}
              du {day(x.date)} · <span className="num">{formatEUR(x.amountHt)}</span> HT
            </span>
            {!x.cancelledAt && retirable && !x.purchaseInvoiceId && <CancelReceiptForm receiptId={x.id} />}
          </div>
          {x.cancelledAt && <p className="text-xs no-underline">Retiré : {x.cancelReason}</p>}
        </li>
      ))}
    </ul>
  );
}

function MemeNumero({ doubles }: { doubles: Demande["receipts"] }) {
  return (
    <Alert tone="warning" title="Même numéro d'avoir sur une autre demande">
      {doubles.map((x) => (
        <span key={x.id} className="block">
          Avoir n° {x.number} aussi noté sur{" "}
          {x.alsoOn.map((o, i) => (
            <span key={o.requestId}>
              {i ? ", " : ""}
              <Link href={`/achats/avoirs/${o.requestId}`} className="text-accent hover:underline">
                {o.number}
              </Link>
            </span>
          ))}
          . Total noté pour cet avoir :{" "}
          <span className="num font-medium">
            {formatEUR(x.amountHt.add(Money.sum(x.alsoOn.map((o) => o.amountHt))))} HT
          </span>
          . S&apos;il couvre plusieurs demandes, notez sur chacune sa part : le total ne doit pas dépasser le montant de
          l&apos;avoir.
        </span>
      ))}
    </Alert>
  );
}

function ActionsDemande({
  id,
  data,
  status,
  sendable,
  canApprove,
  central,
}: { id: string; data: Demande; status: CreditStatus; sendable: boolean } & Droits) {
  const { req: r, remainingHt, pennylaneCredits } = data;
  return (
    <>
      {status === "open" && sendable && (
        <form action={emailCreditAction}>
          <FormPending />
          <input type="hidden" name="id" value={id} />
          <Button type="submit" size="sm" data-credit-send>
            <Mail className="h-4 w-4" /> Envoyer au fournisseur
          </Button>
        </form>
      )}
      {status === "open" && (
        <form action={markCreditSentAction}>
          <FormPending />
          <input type="hidden" name="id" value={id} />
          <Button type="submit" variant={sendable ? "ghost" : "secondary"} size="sm">
            {sendable ? "Déjà envoyée autrement" : "Marquer comme envoyée"}
          </Button>
        </form>
      )}
      <div className="border-t border-border pt-3">
        {pennylaneCredits.length > 0 && <TrouvesDansPennylane id={id} data={data} />}
        <p className="mb-2 font-medium">Avoir reçu du fournisseur ?</p>
        <CreditReceiptForm id={id} remaining={remainingHt.toFixed()} minDate={r.requestDate} />
        {central && (
          <Link
            href={`/achats/factures/nouvelle?demande=${id}`}
            className="-mb-2 inline-block py-2 text-xs text-accent hover:underline"
          >
            Ou l&apos;enregistrer comme pièce d&apos;achat (lignes préremplies)
          </Link>
        )}
      </div>
      {status === "partial" && canApprove && <WaiveRemainderForm id={id} remaining={formatEUR(remainingHt)} />}
      <CloseCreditForm id={id} partial={status === "partial"} />
    </>
  );
}

function TrouvesDansPennylane({ id, data }: { id: string; data: Demande }) {
  const { req: r, remainingHt, pennylaneCredits } = data;
  return (
    <div className="mb-3 space-y-2" data-pennylane-credits>
      <p className="font-medium">Trouvé dans Pennylane</p>
      {pennylaneCredits.map((c) => (
        <div key={c.recordId} className="rounded-md border border-border p-2">
          <p className="mb-1 text-xs text-muted">
            Avoir n° {c.number} du {day(c.date)} · {formatEUR(Money.of(c.amountTtc))} TTC
            {c.amountHt === null && " · montant HT à saisir"}
          </p>
          <CreditReceiptForm
            id={id}
            remaining={remainingHt.toFixed()}
            minDate={r.requestDate}
            prefill={{ key: c.recordId, number: c.number, date: c.date, amountHt: c.amountHt }}
          />
        </div>
      ))}
    </div>
  );
}
