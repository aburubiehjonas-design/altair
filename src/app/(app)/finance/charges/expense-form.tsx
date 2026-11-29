"use client";
import { useActionState } from "react";
import { createExpenseAction, type ExpenseFormState } from "./actions";
import { Alert, Button, FieldError, Input, Label, Select } from "@/components/ui/primitives";
import { EXPENSE_CATEGORIES } from "@/lib/finance/operating-result";
import { FR_VAT_RATES } from "@/lib/finance/vat";
import { useKeptSubmit } from "@/components/ui/kept-submit";

export function ExpenseForm({ establishments, defaults }: { establishments: { id: string; name: string }[]; defaults: { establishmentId: string; periodStart: string; periodEnd: string } }) {
  const [state, action, pending] = useActionState<ExpenseFormState, FormData>(createExpenseAction, { status: "idle", message: null, fieldErrors: {}, values: {} });
  const actionSubmit = useKeptSubmit(state, action);
  const v = (k: string, d = "") => state.values[k] ?? d;
  const err = (k: string) => state.fieldErrors[k];
  const key = state.status === "success" ? state.message : "form";
  return (
    <form action={action} onSubmit={actionSubmit} className="space-y-4" key={key}>
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="x-est" required>Établissement</Label>
          <Select id="x-est" name="establishmentId" defaultValue={v("establishmentId", defaults.establishmentId)}>{establishments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select>
          <FieldError id="x-est-err" message={err("establishmentId")} />
        </div>
        <div>
          <Label htmlFor="x-cat" required>Catégorie</Label>
          <Select id="x-cat" name="category" defaultValue={v("category", "food")}>{EXPENSE_CATEGORIES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</Select>
          <FieldError id="x-cat-err" message={err("category")} />
        </div>
        <div>
          <Label htmlFor="x-label" required>Libellé</Label>
          <Input id="x-label" name="label" defaultValue={v("label")} placeholder="Ex. Loyer novembre" aria-invalid={!!err("label")} aria-describedby="x-label-err" />
          <FieldError id="x-label-err" message={err("label")} />
        </div>
        <div>
          <Label htmlFor="x-sup">Fournisseur</Label>
          <Input id="x-sup" name="supplier" defaultValue={v("supplier")} />
        </div>
        <div>
          <Label htmlFor="x-from" required>Début de période</Label>
          <Input id="x-from" type="date" name="periodStart" defaultValue={v("periodStart", defaults.periodStart)} aria-invalid={!!err("periodStart")} />
          <FieldError id="x-from-err" message={err("periodStart")} />
        </div>
        <div>
          <Label htmlFor="x-to" required>Fin de période</Label>
          <Input id="x-to" type="date" name="periodEnd" defaultValue={v("periodEnd", defaults.periodEnd)} aria-invalid={!!err("periodEnd")} />
          <FieldError id="x-to-err" message={err("periodEnd")} />
        </div>
        <div>
          <Label htmlFor="x-ht" required>Montant HT (€)</Label>
          <Input id="x-ht" name="amountHt" inputMode="decimal" defaultValue={v("amountHt")} placeholder="1250,00" aria-invalid={!!err("amountHt")} />
          <FieldError id="x-ht-err" message={err("amountHt")} />
        </div>
        <div>
          <Label htmlFor="x-vat" required>Taux de TVA</Label>
          <Select id="x-vat" name="vatRate" defaultValue={v("vatRate", "0.20")}>{FR_VAT_RATES.map((r) => <option key={r.code} value={r.rate}>{r.label}</option>)}</Select>
          <FieldError id="x-vat-err" message={err("vatRate")} />
        </div>
        <div className="sm:col-span-2">
          <Label htmlFor="x-status" required>Nature de la donnée</Label>
          <Select id="x-status" name="dataStatus" defaultValue={v("dataStatus", "real_unvalidated")}>
            <option value="real_unvalidated">Réelle (facture reçue), non validée</option>
            <option value="provisional">Provisoire (montant attendu, facture non reçue)</option>
            <option value="estimated">Estimée (approximation de gestion)</option>
            <option value="forecast">Prévisionnelle (budget)</option>
          </Select>
        </div>
      </div>
      <Button type="submit" disabled={pending}>{pending ? "Enregistrement…" : "Enregistrer la charge"}</Button>
      <div aria-live="polite">
        {state.status === "success" && state.message && <Alert tone="success" title={state.message} />}
        {state.status === "error" && state.message && <Alert tone="danger" title={state.message} />}
      </div>
    </form>
  );
}
