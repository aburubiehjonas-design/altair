"use client";
import { Alert } from "@/components/ui/primitives";
import { OpenedSince } from "@/components/ui/opened-since";
import { useOrderEditor, type OrderEditorProps } from "./editeur-etat";
import { OrderBar } from "./editeur-barre";
import { OrderLines } from "./editeur-lignes";
import { OrderAddProduct, OrderDraftNotice, OrderHead, OrderTools } from "./editeur-outils";

export function OrderEditor(props: OrderEditorProps) {
  const { orderId, others, supplier, group, today, draftKey = null } = props;
  const o = useOrderEditor(props);
  const { a, aSubmit, setSent, head, values, payload, found, rows } = o;
  return (
    <form
      data-brouillon={draftKey ? "" : undefined}
      action={a}
      onSubmit={(e) => {
        setSent({ head, values });
        aSubmit(e);
      }}
      className="space-y-5"
    >
      {found && <OrderDraftNotice o={o} />}
      <input type="hidden" name="id" value={orderId} />
      <input type="hidden" name="payload" value={payload} />
      <OpenedSince />
      <OrderHead o={o} today={today} />
      <OrderTools o={o} />
      {!rows.length && (
        <Alert tone="info" title="Aucun produit rattaché à ce fournisseur">
          Choisissez-le comme fournisseur habituel sur vos fiches produit, ou ajoutez un produit ci-dessous.
        </Alert>
      )}
      {rows.length > 0 && <OrderLines o={o} />}
      {others.length > 0 && <OrderAddProduct o={o} others={others} />}
      <OrderBar o={o} supplier={supplier} group={group} />
    </form>
  );
}
