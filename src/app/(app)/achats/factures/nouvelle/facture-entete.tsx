"use client";
/** Saisie d'une facture : fournisseur, numéro, dates et TTC imprimé. */
import { CODE_INPUT, Input, Label, Select } from "@/components/ui/primitives";
import type { Facture, InvoiceFormProps } from "./facture-etat";

export function EnteteFacture({
  f,
  establishments,
  suppliers,
  prefill,
}: { f: Facture } & Pick<InvoiceFormProps, "establishments" | "suppliers" | "prefill">) {
  const { supplierId, supplier, head, setHead, pickSupplier, fe } = f;
  return (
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
  );
}
