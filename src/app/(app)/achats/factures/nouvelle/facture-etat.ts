"use client";
/** Saisie d'une facture : lignes, totaux en direct, envoi et brouillon de l'appareil. */
import { useActionState, useMemo, useState } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { createInvoiceAction, type ActionState } from "../../actions";
import { categoryVatRate, editablePrice, invoiceVatRate } from "@/lib/purchasing/invoice-prefill";
import { totalsHint } from "@/lib/purchasing/invoice-preview";
import { computePurchaseTotals } from "@/lib/finance/purchase";
import { Money } from "@/lib/finance/money";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { isRedirect } from "@/lib/web/envoi-reussi";
import { writeStored } from "@/lib/react/use-stored";
import { useDraft } from "@/lib/react/use-draft";
import { invoiceDraftWorthKeeping, parseInvoiceDraft, type InvoiceDraft } from "@/lib/purchasing/form-drafts";
import { newLine, norm, nouvelleCle, type InvoicePrefill, type Item, type Line, type Supplier } from "./facture-commun";

export type InvoiceFormProps = {
  establishments: { id: string; name: string }[];
  suppliers: Supplier[];
  items: Item[];
  defaults: { establishmentId: string; supplierId: string; invoiceDate: string };
  prefill?: InvoicePrefill;
  /** Saisie gardée sur l'appareil sous cette clé jusqu'à l'enregistrement. */
  draftKey?: string | null;
};

export type Facture = ReturnType<typeof useFacture>;

export function useFacture({ establishments, suppliers, items, defaults, prefill, draftKey = null }: InvoiceFormProps) {
  const send = useMemo(
    () => async (prev: ActionState, f: FormData) => {
      try {
        return await createInvoiceAction(prev, f);
      } catch (e) {
        // Redirection : pièce enregistrée, le brouillon n'a plus lieu d'être.
        if (draftKey && isRedirect(e)) writeStored(draftKey, null);
        throw e;
      }
    },
    [draftKey],
  );
  const [state, action, pending] = useActionState<ActionState, FormData>(sansCoupure(send), {
    status: "idle",
    message: null,
    fieldErrors: {},
  });
  const actionSubmit = useKeptSubmit(state, action);
  const [supplierId, setSupplierId] = useState(defaults.supplierId);
  const supplier = suppliers.find((s) => s.id === supplierId);
  const [lines, setLines] = useState<Line[]>(() =>
    prefill?.lines.length
      ? prefill.lines.map((l) => ({
          ...newLine(l.category),
          label: l.label,
          quantity: l.quantity.replace(".", ","),
          unit: l.unit,
          unitPriceHt: editablePrice(l.unitPriceHt),
          vatRate: invoiceVatRate(l.vatRate, l.category),
        }))
      : [newLine(supplier?.defaultCategory ?? "food")],
  );
  const [head, setHead] = useState({
    establishmentId: defaults.establishmentId,
    kind: (prefill?.kind ?? "invoice") as string,
    invoiceNumber: "",
    invoiceDate: defaults.invoiceDate,
    dueDate: "",
    printedTtc: "",
    notes: "",
  });
  // Restaurant changé dans l'en-tête : la page n'est pas rechargée, le formulaire suit (audit 360°, C11-087).
  if (useChanged(defaults.establishmentId)) setHead({ ...head, establishmentId: defaults.establishmentId });

  const update = (key: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  // Fournisseur choisi : les lignes encore vides prennent sa catégorie et sa TVA (un caviste ne s'ouvre pas à 5,5 %).
  const pickSupplier = (id: string) => {
    setSupplierId(id);
    const category = suppliers.find((x) => x.id === id)?.defaultCategory;
    if (category)
      setLines((ls) =>
        ls.map((l) => (l.label || l.unitPriceHt ? l : { ...l, category, vatRate: categoryVatRate(category) })),
      );
  };
  const pickItem = (key: number, label: string) => {
    const it = items.find((i) => i.name.toLowerCase() === label.trim().toLowerCase());
    update(
      key,
      it
        ? { label, unit: it.unit, category: it.category, vatRate: invoiceVatRate(it.vatRate, it.category) }
        : { label },
    );
  };

  // Aperçu calculé par le même moteur que le serveur (decimal.js, aucun flottant).
  const preview = useMemo(() => {
    try {
      const t = computePurchaseTotals(
        lines.map((l) => ({ quantity: norm(l.quantity), unitPriceHt: norm(l.unitPriceHt), vatRate: l.vatRate })),
      );
      const gap =
        head.printedTtc && /^\d+(\.\d{1,2})?$/.test(norm(head.printedTtc))
          ? Money.of(norm(head.printedTtc)).sub(t.ttc)
          : null;
      return { ok: true as const, t, lineHt: t.lines.map((l) => l.lineHt), gap };
    } catch (e) {
      const hint = totalsHint(lines.map((l) => ({ quantity: norm(l.quantity), unitPriceHt: norm(l.unitPriceHt) })));
      return { ok: false as const, error: hint ?? `Totaux : ${(e as Error).message}` };
    }
  }, [lines, head.printedTtc]);

  const payload = JSON.stringify({
    ...head,
    supplierId,
    purchaseOrderId: prefill?.purchaseOrderId ?? null,
    creditRequestId: prefill?.creditRequestId ?? null,
    lines: lines.map(({ key: _k, ...l }) => ({ ...l, quantity: norm(l.quantity), unitPriceHt: norm(l.unitPriceHt) })),
  });
  const fe = state.fieldErrors;
  const current: InvoiceDraft = { supplierId, head, lines: lines.map(({ key: _k, ...l }) => l) };
  const draft = useDraft(draftKey, JSON.stringify(current), invoiceDraftWorthKeeping(current));
  const found = parseInvoiceDraft(draft.found, {
    suppliers: new Set(suppliers.map((x) => x.id)),
    establishments: new Set(establishments.map((x) => x.id)),
    fields: Object.keys(head),
  });
  const reprendre = (saisie: InvoiceDraft) => {
    setSupplierId(saisie.supplierId);
    setHead((h) => ({ ...h, ...saisie.head }));
    setLines(saisie.lines.map((l) => ({ ...l, key: nouvelleCle() })));
  };

  return {
    state,
    action,
    pending,
    actionSubmit,
    supplierId,
    supplier,
    lines,
    setLines,
    head,
    setHead,
    update,
    pickSupplier,
    pickItem,
    preview,
    payload,
    fe,
    draft,
    found,
    reprendre,
  };
}
