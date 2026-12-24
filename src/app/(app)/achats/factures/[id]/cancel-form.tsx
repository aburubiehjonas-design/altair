"use client";
import { useActionState } from "react";
import { cancelInvoiceAction, type ActionState } from "../../actions";
import { Alert, Button, Input, Label } from "@/components/ui/primitives";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { sansCoupure } from "@/lib/web/coupure-reseau";

export function CancelInvoiceForm({ id }: { id: string }) {
  const [s, a, p] = useActionState<ActionState, FormData>(sansCoupure(cancelInvoiceAction), {
    status: "idle",
    message: null,
    fieldErrors: {},
  });
  const aSubmit = useKeptSubmit(s, a);
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-3">
      <input type="hidden" name="id" value={id} />
      <div>
        <Label
          htmlFor="c-reason"
          required
          aide="La raison de l'annulation. Elle reste visible dans le journal, avec votre nom et la date."
        >
          Pourquoi annuler cette pièce ?
        </Label>
        <Input id="c-reason" name="reason" required minLength={3} placeholder="Ex. erreur de quantité ligne 2" />
      </div>
      <Button type="submit" variant="danger" size="sm" disabled={p}>
        Annuler cette pièce
      </Button>
      <div aria-live="polite">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
      </div>
    </form>
  );
}
