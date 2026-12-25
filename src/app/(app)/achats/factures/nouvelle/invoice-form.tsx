"use client";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { useActionState, useMemo, useState } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { Plus, Trash2 } from "lucide-react";
import { createInvoiceAction, type ActionState } from "../../actions";
import { CODE_INPUT, Alert, Button, Input, Label, Select } from "@/components/ui/primitives";
import { EXPENSE_CATEGORIES } from "@/lib/finance/operating-result";
import { FR_VAT_RATES } from "@/lib/finance/vat";
import { categoryVatRate, editablePrice, invoiceVatRate } from "@/lib/purchasing/invoice-prefill";
import { totalsHint } from "@/lib/purchasing/invoice-preview";
import { computePurchaseTotals } from "@/lib/finance/purchase";
import { Money, formatEUR } from "@/lib/finance/money";
import { formatVatRate } from "@/lib/finance/format";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { isRedirect } from "@/lib/web/envoi-reussi";
import { writeStored } from "@/lib/react/use-stored";
import { useDraft } from "@/lib/react/use-draft";
import { invoiceDraftWorthKeeping, parseInvoiceDraft, type InvoiceDraft } from "@/lib/purchasing/form-drafts";

type Supplier = { id: string; name: string; defaultCategory: string; paymentTermsDays: number | null };
type Item = { name: string; unit: string; category: string; vatRate: string | null };
type Line = {
  key: number;
  label: string;
  category: string;
  quantity: string;
  unit: string;
  unitPriceHt: string;
  vatRate: string;
  trackPrice: boolean;
};

const UNITS = [
  "kg",
  "g",
  "L",
  "cl",
  "pièce",
  "botte",
  "carton",
  "colis",
  "bouteille",
  "fût",
  "lot",
  "heure",
  "forfait",
];
const norm = (v: string) => typedNumber(v);
const cell = "h-9 text-meta";
/** Téléphone : chaque champ de ligne porte son libellé (l'en-tête du tableau est masqué). */
const lab =
  "max-xl:p-0 max-xl:before:content-[attr(data-label)] max-xl:before:mb-1 max-xl:before:block max-xl:before:text-xs max-xl:before:font-medium max-xl:before:text-muted";

let seq = 1;
const newLine = (category: string): Line => ({
  key: seq++,
  label: "",
  category,
  quantity: "1",
  unit: "kg",
  unitPriceHt: "",
  vatRate: categoryVatRate(category),
  trackPrice: true,
});

export type InvoicePrefill = {
  purchaseOrderId?: string;
  orderNumber?: string;
  creditRequestId?: string;
  requestNumber?: string;
  kind?: "invoice" | "credit_note";
  lines: {
    label: string;
    category: string;
    quantity: string;
    unit: string;
    unitPriceHt: string;
    vatRate: string | null;
  }[];
};

export function InvoiceForm({
  establishments,
  suppliers,
  items,
  defaults,
  prefill,
  draftKey = null,
}: {
  establishments: { id: string; name: string }[];
  suppliers: Supplier[];
  items: Item[];
  defaults: { establishmentId: string; supplierId: string; invoiceDate: string };
  prefill?: InvoicePrefill;
  /** Saisie gardée sur l'appareil sous cette clé jusqu'à l'enregistrement. */
  draftKey?: string | null;
}) {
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
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setSupplierId(found.supplierId);
                setHead((h) => ({ ...h, ...found.head }));
                setLines(found.lines.map((l) => ({ ...l, key: seq++ })));
              }}
            >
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
      <div className="grid grid-cols-2 gap-4 lg:grid-cols-4">
        <div className="max-sm:col-span-2">
          <Label htmlFor="i-sup" required>
            Fournisseur
          </Label>
          <Select
            id="i-sup"
            required
            disabled={!!prefill}
            value={supplierId}
            onChange={(e) => pickSupplier(e.target.value)}
          >
            <option value="">Choisir un fournisseur…</option>
            {suppliers.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </Select>
        </div>
        <div className="max-sm:col-span-2">
          <Label htmlFor="i-est" required>
            Établissement
          </Label>
          <Select
            id="i-est"
            disabled={!!prefill}
            value={head.establishmentId}
            onChange={(e) => setHead({ ...head, establishmentId: e.target.value })}
          >
            {establishments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="i-kind" required>
            Type de pièce
          </Label>
          <Select
            id="i-kind"
            disabled={!!prefill}
            value={head.kind}
            onChange={(e) => setHead({ ...head, kind: e.target.value })}
          >
            <option value="invoice">Facture</option>
            <option value="credit_note">Avoir (diminue les achats)</option>
          </Select>
        </div>
        <div>
          <Label htmlFor="i-num" required>
            Numéro
          </Label>
          <Input
            id="i-num"
            {...CODE_INPUT}
            value={head.invoiceNumber}
            onChange={(e) => setHead({ ...head, invoiceNumber: e.target.value })}
            placeholder="FA-2026-0142"
            aria-invalid={!!fe.invoiceNumber}
          />
          {fe.invoiceNumber && <p className="mt-1 text-xs text-danger">{fe.invoiceNumber}</p>}
        </div>
        <div>
          <Label htmlFor="i-date" required>
            Date de la pièce
          </Label>
          <Input
            id="i-date"
            type="date"
            value={head.invoiceDate}
            onChange={(e) => setHead({ ...head, invoiceDate: e.target.value })}
          />
        </div>
        <div>
          <Label htmlFor="i-due">Échéance</Label>
          <Input
            id="i-due"
            type="date"
            value={head.dueDate}
            onChange={(e) => setHead({ ...head, dueDate: e.target.value })}
            aria-describedby="i-due-hint"
          />
          <p id="i-due-hint" className="mt-1 text-xs text-muted">
            {supplier?.paymentTermsDays != null
              ? `Vide = date + ${supplier.paymentTermsDays} jours (délai du fournisseur)`
              : "Facultatif"}
          </p>
        </div>
        <div className="max-sm:col-span-2">
          <Label htmlFor="i-printed">TTC imprimé sur la pièce</Label>
          <Input
            id="i-printed"
            inputMode="decimal"
            value={head.printedTtc}
            onChange={(e) => setHead({ ...head, printedTtc: e.target.value })}
            placeholder="Pour contrôle"
          />
        </div>
        <div className="max-sm:col-span-2">
          <Label htmlFor="i-notes">Note</Label>
          <Input id="i-notes" value={head.notes} onChange={(e) => setHead({ ...head, notes: e.target.value })} />
        </div>
      </div>

      <div className="overflow-x-auto rounded-xl border border-border">
        <table className="w-full text-sm max-xl:block xl:min-w-[1080px]">
          <thead className="bg-surface-2/70 text-xs font-semibold text-muted max-xl:sr-only [&_th]:font-semibold">
            <tr>
              <th className="py-2.5 pl-3 pr-2 text-left">Désignation</th>
              <th className="px-2 text-left">Catégorie</th>
              <th className="px-2 text-left">Quantité</th>
              <th className="px-2 text-left">Unité</th>
              <th className="px-2 text-left">Prix unitaire HT</th>
              <th className="px-2 text-left">TVA</th>
              <th className="px-2 text-right">Total HT</th>
              <th className="px-2 text-center" title="Suivre le prix de cet article">
                Suivi prix
              </th>
              <th className="px-2">
                <span className="sr-only">Supprimer</span>
              </th>
            </tr>
          </thead>
          <tbody className="max-xl:block">
            {lines.map((l, i) => (
              <tr
                key={l.key}
                className="border-t border-border/60 max-xl:grid max-xl:grid-cols-2 sm:max-xl:grid-cols-4 max-xl:gap-3 max-xl:p-3 max-xl:first:border-t-0"
              >
                <td data-label="Désignation" className={`p-2 pl-3 max-xl:col-span-2 ${lab}`}>
                  <Input
                    aria-label={`Désignation ligne ${i + 1}`}
                    list="known-items"
                    value={l.label}
                    onChange={(e) => pickItem(l.key, e.target.value)}
                    className={cell + " xl:min-w-56"}
                    placeholder="Ex. Beurre doux AOP"
                  />
                </td>
                <td data-label="Catégorie" className={`p-2 max-xl:col-span-2 ${lab}`}>
                  <Select
                    aria-label={`Catégorie ligne ${i + 1}`}
                    value={l.category}
                    onChange={(e) => update(l.key, { category: e.target.value })}
                    className={cell + " w-full xl:w-48"}
                  >
                    {EXPENSE_CATEGORIES.map((c) => (
                      <option key={c.code} value={c.code}>
                        {c.label}
                      </option>
                    ))}
                  </Select>
                </td>
                <td data-label="Quantité" className={`p-2 ${lab}`}>
                  <Input
                    aria-label={`Quantité ligne ${i + 1}`}
                    inputMode="decimal"
                    value={l.quantity}
                    onChange={(e) => update(l.key, { quantity: e.target.value })}
                    className={cell + " w-full xl:w-24"}
                  />
                </td>
                <td data-label="Unité" className={`p-2 ${lab}`}>
                  <Select
                    aria-label={`Unité ligne ${i + 1}`}
                    value={l.unit}
                    onChange={(e) => update(l.key, { unit: e.target.value })}
                    className={cell + " w-full xl:w-32"}
                  >
                    {(UNITS.includes(l.unit) ? UNITS : [l.unit, ...UNITS]).map((u) => (
                      <option key={u} value={u}>
                        {u}
                      </option>
                    ))}
                  </Select>
                </td>
                <td data-label="Prix unitaire HT" className={`p-2 ${lab}`}>
                  <Input
                    aria-label={`Prix unitaire HT ligne ${i + 1}`}
                    inputMode="decimal"
                    value={l.unitPriceHt}
                    onChange={(e) => update(l.key, { unitPriceHt: e.target.value })}
                    className={cell + " w-full xl:w-28"}
                    placeholder="0,00"
                  />
                </td>
                <td data-label="TVA" className={`p-2 ${lab}`}>
                  <Select
                    aria-label={`TVA ligne ${i + 1}`}
                    value={l.vatRate}
                    onChange={(e) => update(l.key, { vatRate: e.target.value })}
                    className={cell + " w-full xl:w-24"}
                  >
                    {FR_VAT_RATES.map((r) => (
                      <option key={r.code} value={r.rate}>
                        {formatVatRate(r.rate)}
                      </option>
                    ))}
                  </Select>
                </td>
                <td
                  data-label="Total HT"
                  className={`num whitespace-nowrap px-2 text-right max-xl:text-left max-xl:font-semibold ${lab} max-xl:before:font-sans`}
                >
                  {preview.ok ? formatEUR(preview.lineHt[i]!) : "—"}
                </td>
                <td data-label="Suivi prix" className={`px-2 text-center max-xl:text-left ${lab}`}>
                  <input
                    type="checkbox"
                    aria-label={`Suivre le prix ligne ${i + 1}`}
                    checked={l.trackPrice}
                    onChange={(e) => update(l.key, { trackPrice: e.target.checked })}
                    className="h-4 w-4 align-middle"
                  />
                </td>
                <td
                  className={`p-2 pr-3 max-xl:col-span-2 sm:max-xl:col-span-4 max-xl:justify-end max-xl:border-t max-xl:border-border/60 max-xl:p-0 max-xl:pt-2 ${lines.length === 1 ? "max-xl:hidden" : "max-xl:flex"}`}
                >
                  <button
                    type="button"
                    onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                    disabled={lines.length === 1}
                    className="grid h-8 w-8 place-items-center rounded-btn text-muted hover:bg-danger/8 hover:text-danger disabled:cursor-not-allowed disabled:opacity-40"
                    aria-label={`Supprimer la ligne ${i + 1}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Button
        type="button"
        variant="secondary"
        size="sm"
        onClick={() => setLines((ls) => [...ls, newLine(ls.at(-1)?.category ?? supplier?.defaultCategory ?? "food")])}
      >
        <Plus className="h-4 w-4" /> Ajouter une ligne
      </Button>

      <div className="flex flex-wrap items-start justify-between gap-6 border-t border-border pt-4">
        <div className="min-w-64 text-sm" aria-live="polite">
          {preview.ok ? (
            <dl className="grid grid-cols-[auto_auto] gap-x-6 gap-y-1">
              {preview.t.byRate.map((r) => (
                <div key={r.rate.toString()} className="contents text-muted">
                  <dt>
                    TVA {formatVatRate(r.rate)} sur {formatEUR(r.ht)}
                  </dt>
                  <dd className="num text-right">{formatEUR(r.vat)}</dd>
                </div>
              ))}
              <dt className="font-medium">Total HT</dt>
              <dd className="num text-right font-medium">{formatEUR(preview.t.ht)}</dd>
              <dt>Total TVA</dt>
              <dd className="num text-right">{formatEUR(preview.t.vat)}</dd>
              <dt className="font-semibold">Total TTC</dt>
              <dd className="num text-right font-semibold">{formatEUR(preview.t.ttc)}</dd>
            </dl>
          ) : (
            <p className="rounded-xl border border-dashed border-border bg-surface-2/60 px-3 py-2.5 text-meta leading-snug text-muted">
              {preview.error}
            </p>
          )}
          {preview.ok && preview.gap && !preview.gap.isZero() && (
            <p className="mt-2 rounded-xl border border-warning/25 bg-warning/8 px-3 py-2 text-xs text-warning">
              Écart de {formatEUR(preview.gap)} avec le TTC imprimé. Vérifiez les lignes ; l&apos;écart sera conservé et
              signalé si vous enregistrez.
            </p>
          )}
        </div>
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
