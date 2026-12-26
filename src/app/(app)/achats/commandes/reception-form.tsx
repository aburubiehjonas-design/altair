"use client";
import { type FormEvent } from "react";
import { confirmSubmit } from "@/components/ui/confirm-dialog";
import { receptionDoubt } from "@/lib/purchasing/typing-doubts";
import { OfflineNotice } from "@/components/purchasing/offline-queue";
import { Alert } from "@/components/ui/primitives";
import { ReceptionMoment } from "./reception-moment";
import { norm, okNum } from "./formulaire-commun";
import { useReception, type ReceptionProps } from "./reception-etat";
import { ReceptionDraftNotice, ReceptionRow, ReceptionVisual } from "./reception-lignes";
import { ReceptionWindow } from "./reception-fenetre";
import { ReceptionBackorder, ReceptionBar, ReceptionTemperatureNotice } from "./reception-bas";

export function ReceptionForm(props: ReceptionProps) {
  const { orderId, today, prefill, deliveryNoteNumber, haccp = false } = props;
  const r = useReception(props);
  const { offline, lines, vals, a, aSubmit, openLine, missingLines } = r;
  const submit = (e: FormEvent<HTMLFormElement>) => {
    const go = (ev: FormEvent<HTMLFormElement>) => {
      if (!offline.keepIfOffline(ev)) aSubmit(ev);
    };
    const message = receptionDoubt(
      lines.flatMap((l) => {
        const v = vals[l.id]!;
        if (!okNum(v.q) || !okNum(v.p)) return [];
        return [
          {
            name: l.name,
            unit: l.unit,
            ordered: l.quantity,
            received: norm(v.q),
            orderedPrice: l.unitPriceHt,
            receivedPrice: norm(v.p),
          },
        ];
      }),
    );
    if (message) confirmSubmit(e, { message, confirmLabel: "Oui, enregistrer", danger: false }, go);
    else go(e);
  };
  return (
    <form data-brouillon action={a} onSubmit={submit} className="space-y-4">
      <OfflineNotice queue={offline} what="la réception" />
      {!offline.waiting && <ReceptionDraftNotice r={r} />}
      <input type="hidden" name="id" value={orderId} />
      {/* A-05 (audit Achats 14/12) : la réception commence par les produits ; date, heure et BL sont déjà remplis. */}
      <ReceptionMoment today={today} deliveryNoteNumber={deliveryNoteNumber} />
      {prefill && (
        <Alert tone="info" title="Quantités et prix préremplis depuis le bon de livraison lu.">
          Vérifiez d&apos;un coup d&apos;œil puis validez : un produit absent du bon est à 0.
        </Alert>
      )}
      {/* v0.257 (demande du porteur, maquette validée le 07/12/2026) : on touche chaque produit, une fenêtre s'ouvre au centre. */}
      <ul className="space-y-2" data-reception-lines>
        {lines.map((l) => (
          <ReceptionRow key={l.id} r={r} l={l} haccp={haccp} />
        ))}
      </ul>
      {/* Audit ChatGPT OPS-01 (v0.563) : le contrôle visuel est déclaré, jamais supposé conforme par le logiciel. */}
      {haccp && <ReceptionVisual r={r} />}
      {openLine && <ReceptionWindow r={r} l={openLine} today={today} haccp={haccp} />}
      <ReceptionTemperatureNotice r={r} />
      {missingLines.length > 0 && <ReceptionBackorder r={r} today={today} />}
      <ReceptionBar r={r} />
      <p className="text-xs text-muted">
        Mettez 0 pour un produit non livré (ou la quantité réellement reçue pour une livraison partielle). La réception
        entre dans le stock et fige la commande. Date limite et n° de lot sont facultatifs : renseignés, ils alimentent
        l&apos;alerte de péremption (Inventaire › Dates limites).
      </p>
    </form>
  );
}
