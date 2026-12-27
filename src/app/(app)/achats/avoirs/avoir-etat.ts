"use client";
/** Demande d'avoir : lignes, montants, envoi et brouillon de l'appareil. */
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { useActionState, useMemo, useState } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { createCreditRequestAction } from "./actions";
import { D } from "@/lib/finance/decimal";
import { Money } from "@/lib/finance/money";
import { clearingDraft, useKeptDraft } from "@/components/ui/kept-draft";
import { parseCreditDraft, type CreditDraft } from "@/lib/purchasing/form-drafts";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import {
  amount,
  creditMissing,
  fr,
  idle,
  norm,
  nouvelleCle,
  REMOVABLE,
  unitPrice,
  withKey,
  type CreditLineInit,
  type Item,
  type Line,
} from "./avoir-commun";

export type CreditRequestProps = {
  establishments: { id: string; name: string }[];
  suppliers: { id: string; name: string }[];
  items: Item[];
  reasons: readonly { code: string; label: string }[];
  defaults: {
    establishmentId: string;
    supplierId: string;
    requestDate: string;
    purchaseOrderId: string | null;
    invoiceId: string | null;
  };
  initialLines: CreditLineInit[];
  receivedLines: CreditLineInit[];
  reference: string | null;
  canAdjustStock: boolean;
  /** Prix mercuriale du fournisseur par produit (prix par unité de stock), pour préremplir une erreur de prix. */
  mercuriale?: Record<string, string>;
  /** Saisie gardée sur l'appareil sous cette clé jusqu'à l'enregistrement. */
  draftKey: string;
};

export type DemandeAvoir = ReturnType<typeof useDemandeAvoir>;

export function useDemandeAvoir({
  items,
  reasons,
  defaults,
  initialLines,
  mercuriale = {},
  draftKey,
}: CreditRequestProps) {
  const send = useMemo(() => clearingDraft(draftKey, createCreditRequestAction), [draftKey]);
  const [s, a, p] = useActionState(sansCoupure(send, { uneFois: true }), idle);
  const aSubmit = useKeptSubmit(s, a);
  const locked = !!(defaults.purchaseOrderId || defaults.invoiceId);
  const [head, setHead] = useState({
    establishmentId: defaults.establishmentId,
    supplierId: defaults.supplierId,
    requestDate: defaults.requestDate,
    comment: "",
  });
  // Restaurant changé dans l'en-tête : la page n'est pas rechargée, le formulaire suit (audit 360°, C11-087).
  if (useChanged(defaults.establishmentId)) setHead({ ...head, establishmentId: defaults.establishmentId });
  const [removeFromStock, setRemoveFromStock] = useState(false);
  const blank = (): CreditLineInit => ({
    itemId: null,
    label: "",
    unit: "kg",
    category: "food",
    reason: reasons[0]?.code ?? "manquant",
    quantity: "1",
    unitPriceHt: "",
    note: "",
  });
  const [lines, setLines] = useState<Line[]>(() =>
    (initialLines.length ? initialLines : locked ? [] : [blank()]).map(withKey),
  );
  const current: CreditDraft = {
    head,
    removeFromStock,
    lines: lines.map(({ key: _k, ...l }) => ({
      itemId: l.itemId,
      label: l.label,
      unit: l.unit,
      category: l.category,
      reason: l.reason,
      quantity: l.quantity,
      unitPriceHt: l.unitPriceHt,
      note: l.note,
      expectedUnitPriceHt: l.expectedUnitPriceHt ?? "",
      deliveredUnitPriceHt: l.deliveredUnitPriceHt ?? "",
    })),
  };
  const draft = useKeptDraft(draftKey, JSON.stringify(initialLines), current, parseCreditDraft);
  const update = (key: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  // Prix mercuriale du fournisseur choisi à l'ouverture seulement (un autre fournisseur : prix à saisir).
  const mercu = (itemId: string | null) =>
    head.supplierId === defaults.supplierId && itemId && mercuriale[itemId]
      ? fr(new D(mercuriale[itemId]!).toDecimalPlaces(4).toString())
      : "";
  /** Autre fournisseur : un prix mercuriale prérempli était celui du précédent, il est à ressaisir. */
  const pickSupplier = (supplierId: string) => {
    setHead({ ...head, supplierId });
    setLines((ls) =>
      ls.map((l) =>
        l.expectedUnitPriceHt && l.expectedUnitPriceHt === mercu(l.itemId) ? { ...l, expectedUnitPriceHt: "" } : l,
      ),
    );
  };
  const pickLabel = (key: number, label: string) => {
    const it = items.find((i) => i.name.toLowerCase() === label.trim().toLowerCase());
    setLines((ls) =>
      ls.map((l) => {
        if (l.key !== key) return l;
        const next = it
          ? { ...l, label, itemId: it.id, unit: it.unit, category: it.category }
          : { ...l, label, itemId: null };
        return next.reason === "erreur_prix" && !next.expectedUnitPriceHt
          ? { ...next, expectedUnitPriceHt: mercu(next.itemId) }
          : next;
      }),
    );
  };
  const pickReason = (key: number, reason: string) =>
    setLines((ls) =>
      ls.map((l) =>
        l.key !== key
          ? l
          : reason === "erreur_prix"
            ? { ...l, reason, expectedUnitPriceHt: l.expectedUnitPriceHt || mercu(l.itemId) }
            : { ...l, reason },
      ),
    );
  const amounts = lines.map(amount);
  const total = useMemo(() => (amounts.every((x) => x) ? Money.sum(amounts as Money[]) : null), [amounts]);
  // Bouton grisé : dire ce qui l'empêche.
  const missing = creditMissing(head.supplierId, lines);
  const removable = lines.filter((l) => l.itemId && REMOVABLE.includes(l.reason));
  const payload = JSON.stringify({
    ...head,
    removeFromStock: removeFromStock && removable.length > 0,
    purchaseOrderId: defaults.purchaseOrderId,
    invoiceId: defaults.invoiceId,
    lines: lines.map(({ key: _k, ...l }) => ({
      ...l,
      quantity: norm(l.quantity),
      unitPriceHt: unitPrice({ ...l, key: 0 }),
      expectedUnitPriceHt: l.reason === "erreur_prix" ? norm(l.expectedUnitPriceHt ?? "") || null : null,
      deliveredUnitPriceHt: l.reason === "erreur_prix" ? norm(l.deliveredUnitPriceHt ?? "") || null : null,
    })),
  });
  const reprendre = () => {
    const f = draft.found!;
    setHead(locked ? { ...head, requestDate: f.head.requestDate, comment: f.head.comment } : f.head);
    setRemoveFromStock(f.removeFromStock);
    setLines(f.lines.map((l) => ({ ...l, key: nouvelleCle() })));
  };

  return {
    s,
    a,
    p,
    aSubmit,
    locked,
    head,
    setHead,
    pickSupplier,
    removeFromStock,
    setRemoveFromStock,
    lines,
    setLines,
    draft,
    reprendre,
    update,
    pickLabel,
    pickReason,
    amounts,
    total,
    missing,
    removable,
    payload,
    ajouter: (l: CreditLineInit = blank()) => setLines((ls) => [...ls, withKey(l)]),
  };
}
