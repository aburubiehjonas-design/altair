"use client";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { useActionState, useState } from "react";
import { Alert, Button } from "@/components/ui/primitives";
import { approveOrderAction, rejectOrderAction, type OrderState } from "@/app/(app)/achats/commandes/actions";

const IDLE: OrderState = { status: "idle", message: null };

/** Valider (un clic : la commande part chez le fournisseur) ou refuser avec un motif court (v0.401). */
export function ApprovalActions({
  orderId,
  totalHt,
  compact = false,
}: {
  orderId: string;
  /** Montant affiché : il part avec « Valider », pour ne pas valider une commande modifiée entre-temps. */
  totalHt: string;
  compact?: boolean;
}) {
  const [ok, approve, approving] = useActionState(sansCoupure(approveOrderAction), IDLE);
  const [no, reject, rejecting] = useActionState(sansCoupure(rejectOrderAction), IDLE);
  const [ask, setAsk] = useState(false);
  const done = ok.status === "success" ? ok : no.status === "success" ? no : null;
  if (done)
    return (
      <p role="status" className="text-meta font-semibold text-success" data-approval-done>
        {done.message}
      </p>
    );
  return (
    <div className="space-y-2" data-approval-actions={orderId}>
      {!ask ? (
        <div className="flex gap-2">
          <form action={approve} className="flex-1">
            <input type="hidden" name="id" value={orderId} />
            <input type="hidden" name="total" value={totalHt} />
            <Button
              type="submit"
              className="w-full"
              size={compact ? "sm" : undefined}
              disabled={approving}
              data-approve
            >
              {approving ? "Envoi…" : "Valider"}
            </Button>
          </form>
          <Button
            type="button"
            variant="secondary"
            size={compact ? "sm" : undefined}
            onClick={() => setAsk(true)}
            data-reject-open
          >
            Refuser
          </Button>
        </div>
      ) : (
        <form action={reject} className="flex gap-2">
          <input type="hidden" name="id" value={orderId} />
          <input
            name="reason"
            required
            minLength={3}
            maxLength={300}
            autoFocus
            placeholder="Motif"
            aria-label="Motif du refus"
            className="h-10 min-w-0 flex-1 rounded-xl border border-border bg-field px-3 text-sm"
            data-reject-reason
          />
          <Button type="submit" variant="secondary" size="sm" className="h-10" disabled={rejecting} data-reject>
            Refuser
          </Button>
        </form>
      )}
      {(ok.status === "error" || no.status === "error") && (
        <Alert tone="danger" title={(ok.status === "error" ? ok.message : no.message) ?? ""} />
      )}
    </div>
  );
}
