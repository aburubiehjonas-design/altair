"use client";
import { useActionState } from "react";
import { createInventoryAction, saveCountsAction, type StockState } from "./actions";
import { Alert, Button, Input, Label, Select } from "@/components/ui/primitives";

const idle: StockState = { status: "idle", message: null };
const Result = ({ s }: { s: StockState }) => <div aria-live="polite">{s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}</div>;

export function NewInventoryForm({ establishments, defaults }: { establishments: { id: string; name: string }[]; defaults: { establishmentId: string; countDate: string } }) {
  const [s, a, p] = useActionState(createInventoryAction, idle);
  return (
    <form action={a} className="space-y-3">
      <div><Label htmlFor="n-est" required>Établissement</Label><Select id="n-est" name="establishmentId" defaultValue={defaults.establishmentId}>{establishments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></div>
      <div className="grid grid-cols-2 gap-3">
        <div><Label htmlFor="n-date" required>Date du comptage</Label><Input id="n-date" type="date" name="countDate" defaultValue={defaults.countDate} required /></div>
        <div><Label htmlFor="n-label">Libellé</Label><Input id="n-label" name="label" placeholder="Ex. Fin de mois" /></div>
      </div>
      <Button type="submit" size="sm" disabled={p}>Commencer l&apos;inventaire</Button>
      <Result s={s} />
    </form>
  );
}

type Row = { itemId: string; name: string; unit: string; categoryLabel: string; quantity: string; lastPrice: string | null };

export function CountForm({ id, rows }: { id: string; rows: Row[] }) {
  const [s, a, p] = useActionState(saveCountsAction, idle);
  let lastCat = "";
  return (
    <form action={a} className="space-y-4">
      <input type="hidden" name="id" value={id} />
      <div className="overflow-x-auto">
        <table className="w-full text-sm">
          <thead className="text-[11px] uppercase tracking-wider text-muted"><tr><th className="py-2 text-left">Article</th><th className="text-left">Dernier prix HT</th><th className="w-40 text-left">Quantité comptée</th></tr></thead>
          <tbody>
            {rows.map((r) => {
              const header = r.categoryLabel !== lastCat ? (lastCat = r.categoryLabel) : null;
              return [
                header && <tr key={`h-${r.itemId}`}><td colSpan={3} className="pt-4 pb-1 text-xs font-semibold uppercase tracking-wider text-accent">{header}</td></tr>,
                <tr key={r.itemId} className="border-t border-border/60">
                  <td className="py-1.5"><label htmlFor={`q-${r.itemId}`}>{r.name}</label></td>
                  <td className="num text-xs text-muted">{r.lastPrice ?? <span className="text-warning">aucun achat</span>}</td>
                  <td className="py-1.5"><div className="flex items-center gap-2"><Input id={`q-${r.itemId}`} name={`q:${r.itemId}`} defaultValue={r.quantity} inputMode="decimal" className="h-8 w-28 text-right" placeholder="—" /><span className="text-xs text-muted">{r.unit}</span></div></td>
                </tr>,
              ];
            })}
          </tbody>
        </table>
      </div>
      <p className="text-xs text-muted">Laissez vide un article non compté. Les quantités sont dans l&apos;unité d&apos;achat de l&apos;article.</p>
      <div className="flex flex-wrap gap-2">
        <Button type="submit" name="intent" value="save" variant="secondary" size="sm" disabled={p}>Enregistrer le brouillon</Button>
        <Button type="submit" name="intent" value="validate" size="sm" disabled={p}>Valider l&apos;inventaire</Button>
      </div>
      <p className="text-[11px] text-muted">La validation valorise chaque article au dernier prix d&apos;achat connu à la date du comptage, puis fige l&apos;inventaire.</p>
      <Result s={s} />
    </form>
  );
}
