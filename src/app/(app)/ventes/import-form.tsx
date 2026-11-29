"use client";
import { useActionState } from "react";
import { importSalesAction, type ImportState } from "./actions";
import { Alert, Button, Input, Label, Select } from "@/components/ui/primitives";
import { Money, formatEUR } from "@/lib/finance/money";
import { useKeptSubmit } from "@/components/ui/kept-submit";

export function ImportForm({ establishments, defaultEstablishment }: { establishments: { id: string; name: string }[]; defaultEstablishment: string }) {
  const [state, action, pending] = useActionState<ImportState, FormData>(importSalesAction, { status: "idle" });
  const actionSubmit = useKeptSubmit(state, action);
  return (
    <form action={action} onSubmit={actionSubmit} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-3">
        <div>
          <Label htmlFor="establishmentId" required>Établissement</Label>
          <Select id="establishmentId" name="establishmentId" defaultValue={defaultEstablishment} required>
            {establishments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}
          </Select>
        </div>
        <div>
          <Label htmlFor="file" required>Fichier CSV (5 Mo max.)</Label>
          <Input id="file" name="file" type="file" accept=".csv,text/csv,.txt" required className="py-1.5 file:mr-3 file:rounded-md file:border-0 file:bg-surface-3 file:px-3 file:py-1 file:text-xs file:text-fg" />
        </div>
        <div>
          <Label htmlFor="format">Format du fichier</Label>
          <Select id="format" name="format" defaultValue="auto">
            <option value="auto">Détection automatique</option>
            <option value="v1">ALTAIR v1 (simple)</option>
            <option value="v2">ALTAIR v2 (enrichi)</option>
          </Select>
        </div>
      </div>
      <Button type="submit" disabled={pending}>{pending ? "Vérification et import…" : "Vérifier et importer"}</Button>
      <div aria-live="polite">
        {state.status === "success" && (
          <Alert tone="success" title={`${state.rows} ligne(s) importée(s) depuis ${state.fileName}${state.format === "v2" ? ` (format v2, ${state.payments} paiement(s))` : ""}`}>
            Total TTC {formatEUR(Money.of(state.totals.ttc))} · HT {formatEUR(Money.of(state.totals.ht))} · TVA {formatEUR(Money.of(state.totals.vat))}. Statut : donnée réelle non validée.
            {state.warnings.length > 0 && <ul className="mt-2 list-disc pl-5 text-xs">{state.warnings.slice(0, 10).map((w, i) => <li key={i}>Ligne {w.line} : {w.message}</li>)}</ul>}
          </Alert>
        )}
        {state.status === "error" && (
          <Alert tone="danger" title={state.message}>
            {state.errors.length > 0 && (
              <ul className="mt-2 max-h-64 list-disc overflow-auto pl-5 text-xs" data-testid="import-errors">
                {state.errors.map((e, i) => <li key={i}>{e.line > 0 ? `Ligne ${e.line}` : "Fichier"}{e.column ? ` (${e.column})` : ""} : {e.message}</li>)}
              </ul>
            )}
            {state.warnings.length > 0 && (
              <ul className="mt-2 list-disc pl-5 text-xs" data-testid="import-warnings">
                {state.warnings.slice(0, 10).map((w, i) => <li key={i}>Avertissement {w.line > 0 ? `ligne ${w.line}` : "fichier"}{w.column ? ` (${w.column})` : ""} : {w.message}</li>)}
              </ul>
            )}
          </Alert>
        )}
      </div>
    </form>
  );
}
