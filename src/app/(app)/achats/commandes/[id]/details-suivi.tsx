/** Détail d'une commande : suivi, facture, demande d'avoir, commander à nouveau. */
import { FormPending } from "@/components/ui/form-pending";
import { isCentralPurchasing } from "@/lib/purchasing/central";
import Link from "next/link";
import { hasPermission } from "@/lib/auth/permissions";
import { Money, formatEUR } from "@/lib/finance";
import { todayParis } from "@/lib/web/scope";
import { Button, Card, CardTitle, buttonClass } from "@/components/ui/primitives";
import { CancelOrderForm, ReorderForm, RescheduleForm } from "../order-forms";
import { confirmOrderAction } from "../actions";
import { CREDIT_STATUS_LABELS, type CreditStatus } from "@/lib/services/finance/credit-requests-commun";
import { day } from "./order-format";
import { proposedDelivery } from "@/lib/purchasing/order-day";
import type { OrderView } from "./view-data";

export function SuiviCommande({ v }: { v: OrderView }) {
  const { id, status, canManage, canCompose } = v;
  return (
    <Card>
      {(status === "sent" || status === "confirmed") && canManage && <Suivi v={v} />}
      {status === "received" && isCentralPurchasing(v.s.user) && <Facture v={v} />}
      {status === "received" && <Avoirs v={v} />}
      {status === "cancelled" && (
        <p className="text-sm text-muted">
          Commande annulée : elle reste consultable mais n&apos;entre pas dans le stock.
        </p>
      )}
      {!canManage && status !== "received" && status !== "cancelled" && (
        <p className="text-sm text-muted">Lecture seule.</p>
      )}
      {canManage && !canCompose && (
        <p className="mt-3 text-sm text-muted">
          Pour modifier un brouillon ou commander à nouveau, il faut aussi l&apos;accès « Voir les stocks ».
        </p>
      )}
      {canCompose && (
        <div className="mt-6 space-y-2 border-t border-border pt-4">
          <CardTitle hint="Mêmes produits, derniers prix connus">Commander à nouveau</CardTitle>
          <ReorderForm id={id} today={todayParis()} defaultDate={proposedDelivery(v.supplier, new Date())} />
        </div>
      )}
    </Card>
  );
}

function Suivi({ v }: { v: OrderView }) {
  const { id, status, boxes, mailState, o } = v;
  return (
    <div className="space-y-3">
      <CardTitle>Suivi</CardTitle>
      <p className="text-sm text-muted">
        Commande validée le {o.orderedAt ? day(todayParis(o.orderedAt)) : "—"}
        {mailState?.kind === "parti"
          ? ` · bon PDF parti chez ${mailState.to}`
          : mailState?.kind === "en_cours"
            ? ` · e-mail en cours d'envoi à ${mailState.to}`
            : boxes.length
              ? ""
              : " · aucun e-mail de commande sur la fiche fournisseur"}
        .
      </p>
      {status === "sent" && (
        <form action={confirmOrderAction}>
          <FormPending />
          <input type="hidden" name="id" value={id} />
          <Button type="submit" variant="secondary" size="sm">
            Le fournisseur a confirmé
          </Button>
        </form>
      )}
      <div id="jour-de-livraison" className="scroll-mt-24">
        <RescheduleForm id={id} expectedDate={o.expectedDate} today={todayParis()} />
      </div>
      <CancelOrderForm id={id} />
    </div>
  );
}

function Facture({ v }: { v: OrderView }) {
  const { s, id, invoice } = v;
  return (
    <div className="space-y-3">
      <CardTitle>Facture</CardTitle>
      {invoice ? (
        <p className="text-sm">
          Facture{" "}
          <Link href={`/achats/factures/${invoice.id}`} className="font-medium text-accent hover:underline">
            {invoice.number}
          </Link>{" "}
          enregistrée.
        </p>
      ) : (
        <>
          <p className="text-sm text-muted">
            Saisissez la facture du fournisseur : les lignes reçues sont préremplies et le stock n&apos;est pas compté
            deux fois.
          </p>
          {hasPermission(s.ctx, "purchases.manage") && (
            <Link href={`/achats/factures/nouvelle?commande=${id}`} className={buttonClass("primary", "sm")}>
              Saisir la facture
            </Link>
          )}
        </>
      )}
    </div>
  );
}

function Avoirs({ v }: { v: OrderView }) {
  const { id, canManage, requests } = v;
  return (
    <div className="mt-6 space-y-2 border-t border-border pt-4">
      <CardTitle hint="Manquant, abîmé, erreur de prix">Demande d&apos;avoir</CardTitle>
      {requests.map((r) => (
        <p key={r.id} className="text-sm">
          <Link href={`/achats/avoirs/${r.id}`} className="font-medium text-accent hover:underline">
            {r.number}
          </Link>{" "}
          · {formatEUR(Money.of(r.totalHt))} HT · {CREDIT_STATUS_LABELS[r.status as CreditStatus]}
        </p>
      ))}
      {!requests.length && !canManage && <p className="text-sm text-muted">Aucune demande d&apos;avoir.</p>}
      {canManage && (
        <Link href={`/achats/avoirs/nouvelle?commande=${id}`} className={buttonClass("secondary", "sm")}>
          Demander un avoir
        </Link>
      )}
    </div>
  );
}
