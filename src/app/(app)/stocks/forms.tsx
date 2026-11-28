"use client";
import { useActionState } from "react";
import { createInventoryAction, type StockState } from "./actions";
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
