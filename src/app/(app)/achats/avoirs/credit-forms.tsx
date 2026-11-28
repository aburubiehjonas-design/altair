"use client";
import { useActionState, useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { closeCreditRequestAction, createCreditRequestAction, type CreditState } from "./actions";
import { Alert, Button, Input, Label, Select } from "@/components/ui/primitives";
import { D } from "@/lib/finance/decimal";
import { Money, formatEUR } from "@/lib/finance/money";

const idle: CreditState = { status: "idle", message: null };
const norm = (v: string) => v.replace(/[\s €]/g, "").replace(",", ".");
const fr = (v: string) => v.replace(".", ",");
const cell = "h-9 text-[13px]";

export type CreditLineInit = { itemId: string | null; label: string; unit: string; category: string; reason: string; quantity: string; unitPriceHt: string; note: string };
type Line = CreditLineInit & { key: number };
type Item = { id: string; name: string; unit: string; category: string };

let seq = 1;
const withKey = (l: CreditLineInit): Line => ({ ...l, key: seq++, quantity: fr(l.quantity), unitPriceHt: fr(l.unitPriceHt) });

function amount(l: Line): Money | null {
  const q = norm(l.quantity), p = norm(l.unitPriceHt);
  if (!/^\d+(\.\d+)?$/.test(q) || !/^\d+(\.\d+)?$/.test(p)) return null;
  return Money.of(new D(q).times(p)).round();
}

const REMOVABLE = ["abime", "non_conforme", "dlc_courte", "autre"];

export function CreditRequestForm({ establishments, suppliers, items, reasons, defaults, initialLines, receivedLines, reference, canAdjustStock }: {
  establishments: { id: string; name: string }[]; suppliers: { id: string; name: string }[]; items: Item[]; reasons: readonly { code: string; label: string }[];
  defaults: { establishmentId: string; supplierId: string; requestDate: string; purchaseOrderId: string | null; invoiceId: string | null };
  initialLines: CreditLineInit[]; receivedLines: CreditLineInit[]; reference: string | null; canAdjustStock: boolean;
}) {
  const [s, a, p] = useActionState(createCreditRequestAction, idle);
  const locked = !!(defaults.purchaseOrderId || defaults.invoiceId);
  const [head, setHead] = useState({ establishmentId: defaults.establishmentId, supplierId: defaults.supplierId, requestDate: defaults.requestDate, comment: "" });
  const [removeFromStock, setRemoveFromStock] = useState(false);
  const blank = (): CreditLineInit => ({ itemId: null, label: "", unit: "kg", category: "food", reason: reasons[0]?.code ?? "manquant", quantity: "1", unitPriceHt: "", note: "" });
  const [lines, setLines] = useState<Line[]>(() => (initialLines.length ? initialLines : locked ? [] : [blank()]).map(withKey));
  const update = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const pickLabel = (key: number, label: string) => {
    const it = items.find((i) => i.name.toLowerCase() === label.trim().toLowerCase());
    update(key, it ? { label, itemId: it.id, unit: it.unit, category: it.category } : { label, itemId: null });
  };
  const amounts = lines.map(amount);
  const total = useMemo(() => (amounts.every((x) => x) ? Money.sum(amounts as Money[]) : null), [amounts]);
  const removable = lines.filter((l) => l.itemId && REMOVABLE.includes(l.reason));
  const payload = JSON.stringify({ ...head, removeFromStock: removeFromStock && removable.length > 0, purchaseOrderId: defaults.purchaseOrderId, invoiceId: defaults.invoiceId,
    lines: lines.map(({ key: _k, ...l }) => ({ ...l, quantity: norm(l.quantity), unitPriceHt: norm(l.unitPriceHt) })) });

  return (
    <form action={a} className="space-y-5">
      <input type="hidden" name="payload" value={payload} />
      <datalist id="cr-items">{items.map((i) => <option key={i.id} value={i.name}>{i.unit}</option>)}</datalist>
      {reference && <Alert tone="info" title={reference}>Lignes proposées d&apos;après les écarts constatés : gardez celles à réclamer et ajustez quantités et prix.</Alert>}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div><Label htmlFor="cr-sup" required>Fournisseur</Label>
          <Select id="cr-sup" disabled={locked} value={head.supplierId} onChange={(e) => setHead({ ...head, supplierId: e.target.value })}>{suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></div>
        <div><Label htmlFor="cr-est" required>Établissement</Label>
          <Select id="cr-est" disabled={locked} value={head.establishmentId} onChange={(e) => setHead({ ...head, establishmentId: e.target.value })}>{establishments.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select></div>
        <div><Label htmlFor="cr-date" required>Date de la demande</Label><Input id="cr-date" type="date" value={head.requestDate} max={defaults.requestDate} onChange={(e) => setHead({ ...head, requestDate: e.target.value })} /></div>
      </div>

      <div className="overflow-x-auto">
        <table className="w-full min-w-[760px] text-sm">
          <thead className="text-[11px] uppercase tracking-wider text-muted"><tr className="[&>th]:pr-2"><th className="py-2 text-left">Produit</th><th className="text-left">Motif</th><th className="text-right">Quantité</th><th className="text-left">Unité</th><th className="text-right">Prix HT</th><th className="whitespace-nowrap text-right">Montant HT</th><th /></tr></thead>
          <tbody>
            {lines.map((l, i) => (
              <tr key={l.key} className="border-t border-border/60 align-top">
                <td className="py-1.5 pr-2"><Input aria-label={`Produit ${i + 1}`} list="cr-items" value={l.label} onChange={(e) => pickLabel(l.key, e.target.value)} className={cell} />
                  <Input aria-label={`Précision ${i + 1}`} value={l.note} onChange={(e) => update(l.key, { note: e.target.value })} placeholder="Précision (facultatif)" className="mt-1 h-8 text-xs" /></td>
                <td className="py-1.5 pr-2"><Select aria-label={`Motif ${i + 1}`} value={l.reason} onChange={(e) => update(l.key, { reason: e.target.value })} className={cell}>{reasons.map((r) => <option key={r.code} value={r.code}>{r.label}</option>)}</Select></td>
                <td className="py-1.5 pr-2"><Input aria-label={`Quantité ${i + 1}`} inputMode="decimal" value={l.quantity} onChange={(e) => update(l.key, { quantity: e.target.value })} className={`${cell} w-24 text-right`} /></td>
                <td className="py-1.5 pr-2"><Input aria-label={`Unité ${i + 1}`} value={l.unit} disabled={!!l.itemId} onChange={(e) => update(l.key, { unit: e.target.value })} className={`${cell} w-20`} /></td>
                <td className="py-1.5 pr-2"><Input aria-label={`Prix HT ${i + 1}`} inputMode="decimal" value={l.unitPriceHt} onChange={(e) => update(l.key, { unitPriceHt: e.target.value })} placeholder="0,00" className={`${cell} w-24 text-right`} /></td>
                <td className="num py-2 pr-2 text-right">{amounts[i] ? formatEUR(amounts[i]!) : "—"}</td>
                <td className="py-1.5"><button type="button" aria-label={`Retirer la ligne ${i + 1}`} onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} className="grid h-9 w-9 place-items-center rounded-lg text-muted hover:bg-surface-2 hover:text-danger"><Trash2 className="h-4 w-4" /></button></td>
              </tr>
            ))}
          </tbody>
          <tfoot><tr className="border-t border-border"><td colSpan={5} className="py-2 text-right font-semibold">Total demandé HT</td><td className="num py-2 text-right font-semibold">{total ? formatEUR(total) : "—"}</td><td /></tr></tfoot>
        </table>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={() => setLines((ls) => [...ls, withKey(blank())])}><Plus className="h-4 w-4" /> Ajouter une ligne</Button>
        {receivedLines.length > 0 && (
          <Select aria-label="Ajouter un produit livré" value="" onChange={(e) => { const r = receivedLines[Number(e.target.value)]; if (r) setLines((ls) => [...ls, withKey(r)]); }} className="h-9 w-64 text-[13px]">
            <option value="">Ajouter un produit livré…</option>
            {receivedLines.map((r, i) => <option key={i} value={i}>{r.label}</option>)}
          </Select>
        )}
      </div>
      {canAdjustStock && removable.length > 0 && (
        <label className="flex items-start gap-2 rounded-lg border border-border px-3 py-2 text-sm">
          <input type="checkbox" className="mt-0.5 h-4 w-4" checked={removeFromStock} onChange={(e) => setRemoveFromStock(e.target.checked)} />
          <span><span className="font-medium">Retirer du stock / renvoyer au fournisseur</span><br /><span className="text-xs text-muted">{removable.length} ligne{removable.length > 1 ? "s" : ""} (abîmé, non conforme, date courte, autre) : enregistrée{removable.length > 1 ? "s" : ""} en perte « retour fournisseur ». Si la demande est annulée, la marchandise revient dans le stock.</span></span>
        </label>
      )}
      <div><Label htmlFor="cr-comment">Commentaire au fournisseur</Label><Input id="cr-comment" value={head.comment} onChange={(e) => setHead({ ...head, comment: e.target.value })} placeholder="Facultatif" /></div>
      <Button type="submit" disabled={p || !lines.length || !total || total.isZero()}>{p ? "Enregistrement…" : "Créer la demande d'avoir"}</Button>
      <div aria-live="polite">{s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}</div>
    </form>
  );
}

export function CloseCreditForm({ id }: { id: string }) {
  const [s, a, p] = useActionState(closeCreditRequestAction, idle);
  const [mode, setMode] = useState<"refused" | "cancelled" | null>(null);
  if (!mode) return (
    <div className="flex flex-wrap gap-2">
      <Button type="button" variant="ghost" size="sm" onClick={() => setMode("refused")}>Le fournisseur refuse</Button>
      <Button type="button" variant="ghost" size="sm" onClick={() => setMode("cancelled")}>Annuler la demande</Button>
    </div>
  );
  return (
    <form action={a} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="outcome" value={mode} />
      <Input name="reason" aria-label={mode === "refused" ? "Réponse du fournisseur" : "Motif d'annulation"} placeholder={mode === "refused" ? "Réponse du fournisseur" : "Motif de l'annulation"} className="h-9 w-56 text-sm" required minLength={3} />
      <Button type="submit" variant="secondary" size="sm" disabled={p}>{mode === "refused" ? "Enregistrer le refus" : "Confirmer l'annulation"}</Button>
      <Button type="button" variant="ghost" size="sm" onClick={() => setMode(null)}>Retour</Button>
      {s.message && <span className={`text-xs ${s.status === "error" ? "text-danger" : "text-success"}`}>{s.message}</span>}
    </form>
  );
}
