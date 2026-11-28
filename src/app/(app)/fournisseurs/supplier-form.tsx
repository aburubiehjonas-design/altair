"use client";
import { useActionState } from "react";
import { createSupplierAction, updateSupplierAction, type ActionState } from "../achats/actions";
import { Alert, Button, Input, Label, Select } from "@/components/ui/primitives";
import { EXPENSE_CATEGORIES } from "@/lib/finance/operating-result";

type Values = Partial<Record<"name" | "siret" | "vatNumber" | "contactName" | "email" | "phone" | "addressLine" | "postalCode" | "city" | "defaultCategory" | "notes", string | null>> & { paymentTermsDays?: number | null };

export function SupplierForm({ supplier }: { supplier?: Values & { id: string } }) {
  const [s, a, p] = useActionState<ActionState, FormData>(supplier ? updateSupplierAction : createSupplierAction, { status: "idle", message: null, fieldErrors: {} });
  const v = (k: keyof Values) => (supplier?.[k] ?? "") as string;
  const fe = s.fieldErrors;
  const field = (k: keyof Values, label: string, props: Record<string, unknown> = {}, required = false) => (
    <div>
      <Label htmlFor={`s-${k}`} required={required}>{label}</Label>
      <Input id={`s-${k}`} name={k} defaultValue={k === "paymentTermsDays" ? String(supplier?.paymentTermsDays ?? "") : v(k)} aria-invalid={!!fe[k]} {...props} />
      {fe[k] && <p className="mt-1 text-xs text-danger">{fe[k]}</p>}
    </div>
  );
  return (
    <form action={a} className="space-y-4">
      {supplier && <input type="hidden" name="id" value={supplier.id} />}
      <div className="grid gap-4 sm:grid-cols-2">
        {field("name", "Nom", { placeholder: "Ex. Metro Paris Nation" }, true)}
        <div>
          <Label htmlFor="s-cat">Catégorie proposée pour ses lignes</Label>
          <Select id="s-cat" name="defaultCategory" defaultValue={v("defaultCategory") || "food"}>{EXPENSE_CATEGORIES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</Select>
        </div>
        {field("contactName", "Contact")}
        {field("phone", "Téléphone", { type: "tel" })}
        {field("email", "E-mail", { type: "email" })}
        {field("paymentTermsDays", "Délai de paiement (jours)", { inputMode: "numeric", placeholder: "Ex. 30" })}
        {field("siret", "SIRET", { inputMode: "numeric", placeholder: "14 chiffres" })}
        {field("vatNumber", "N° de TVA intracommunautaire")}
        <div className="sm:col-span-2">{field("addressLine", "Adresse")}</div>
        {field("postalCode", "Code postal")}
        {field("city", "Ville")}
        <div className="sm:col-span-2">
          <Label htmlFor="s-notes">Notes (jours de livraison, minimum de commande…)</Label>
          <textarea id="s-notes" name="notes" defaultValue={v("notes")} rows={3} className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-fg" />
        </div>
      </div>
      <Button type="submit" size="sm" disabled={p}>{p ? "Enregistrement…" : supplier ? "Enregistrer les modifications" : "Créer le fournisseur"}</Button>
      <div aria-live="polite">{s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}</div>
    </form>
  );
}
