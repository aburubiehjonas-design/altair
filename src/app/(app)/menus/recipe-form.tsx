"use client";
import { useActionState, useMemo, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { saveRecipeAction, type StockState } from "../stocks/actions";
import { Alert, Button, Input, Label, Select } from "@/components/ui/primitives";
import { FR_VAT_RATES } from "@/lib/finance/vat";
import { formatVatRate } from "@/lib/finance/format";
import { compatibleUnits, computeRecipeCost } from "@/lib/finance/stock";
import { formatEUR } from "@/lib/finance/money";

type Item = { id: string; name: string; unit: string; price: string | null };
type Line = { key: number; itemId: string; quantity: string; unit: string };
type Initial = { id?: string; name: string; course: string; portions: string; sellingPriceTtc: string; vatRate: string; method: string; lines: { itemId: string; quantity: string; unit: string }[] };

const COURSES = [["entree", "Entrée"], ["plat", "Plat"], ["dessert", "Dessert"], ["boisson", "Boisson"], ["accompagnement", "Accompagnement"], ["preparation", "Préparation de base"]] as const;
const norm = (v: string) => v.replace(/[\s €]/g, "").replace(",", ".");
let seq = 1;

export function RecipeForm({ items, initial }: { items: Item[]; initial: Initial }) {
  const [state, action, pending] = useActionState<StockState, FormData>(saveRecipeAction, { status: "idle", message: null });
  const [head, setHead] = useState({ name: initial.name, course: initial.course, portions: initial.portions, sellingPriceTtc: initial.sellingPriceTtc, vatRate: initial.vatRate, method: initial.method });
  const [lines, setLines] = useState<Line[]>(() => initial.lines.map((l) => ({ key: seq++, ...l })));
  const byId = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const update = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const add = () => { const first = items[0]; if (first) setLines((ls) => [...ls, { key: seq++, itemId: first.id, quantity: "", unit: first.unit }]); };

  // Aperçu par le même moteur que le serveur (decimal.js) ; les erreurs de saisie n'interrompent pas l'aperçu.
  const preview = useMemo(() => {
    try {
      const valid = lines.filter((l) => /^\d+(\.\d+)?$/.test(norm(l.quantity)) && byId.has(l.itemId));
      return computeRecipeCost(valid.map((l) => ({ quantity: norm(l.quantity), unit: l.unit, itemUnit: byId.get(l.itemId)!.unit, unitPriceHt: byId.get(l.itemId)!.price })),
        norm(head.portions) || "1", /^\d+(\.\d{1,2})?$/.test(norm(head.sellingPriceTtc)) ? norm(head.sellingPriceTtc) : null, head.vatRate);
    } catch { return null; }
  }, [lines, head, byId]);

  const payload = JSON.stringify({ ...head, lines: lines.map(({ key: _k, ...l }) => ({ ...l, quantity: norm(l.quantity) })) });
  return (
    <form action={action} className="space-y-6">
      {initial.id && <input type="hidden" name="id" value={initial.id} />}
      <input type="hidden" name="payload" value={payload} />
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
        <div className="lg:col-span-2"><Label htmlFor="r-name" required>Nom</Label><Input id="r-name" value={head.name} onChange={(e) => setHead({ ...head, name: e.target.value })} placeholder="Ex. Entrecôte, frites maison" /></div>
        <div><Label htmlFor="r-course" required>Type</Label><Select id="r-course" value={head.course} onChange={(e) => setHead({ ...head, course: e.target.value })}>{COURSES.map(([c, l]) => <option key={c} value={c}>{l}</option>)}</Select></div>
        <div><Label htmlFor="r-portions" required>Portions</Label><Input id="r-portions" inputMode="decimal" value={head.portions} onChange={(e) => setHead({ ...head, portions: e.target.value })} /></div>
        <div className="grid grid-cols-[1fr_auto] gap-2">
          <div><Label htmlFor="r-price">Prix de vente TTC</Label><Input id="r-price" inputMode="decimal" value={head.sellingPriceTtc} onChange={(e) => setHead({ ...head, sellingPriceTtc: e.target.value })} placeholder="18,50" /></div>
          <div><Label htmlFor="r-vat">TVA</Label><Select id="r-vat" value={head.vatRate} onChange={(e) => setHead({ ...head, vatRate: e.target.value })} className="w-24">{FR_VAT_RATES.map((r) => <option key={r.code} value={r.rate}>{formatVatRate(r.rate)}</option>)}</Select></div>
        </div>
      </div>

      <div>
        <h3 className="mb-2 text-sm font-semibold">Ingrédients (pour la recette entière)</h3>
        {!items.length ? <Alert tone="info" title="Aucun article disponible">Les ingrédients viennent des articles suivis dans vos factures d&apos;achat.</Alert> : (
          <div className="space-y-2">
            {lines.map((l, i) => {
              const it = byId.get(l.itemId);
              const cost = preview?.lineCosts[lines.filter((x) => /^\d+(\.\d+)?$/.test(norm(x.quantity)) && byId.has(x.itemId)).indexOf(l)];
              return (
                <div key={l.key} className="grid grid-cols-[1fr_7rem_6rem_7rem_2.5rem] items-center gap-2">
                  <Select aria-label={`Ingrédient ${i + 1}`} value={l.itemId} onChange={(e) => { const n = byId.get(e.target.value)!; update(l.key, { itemId: n.id, unit: n.unit }); }} className="h-9 text-[13px]">
                    {items.map((x) => <option key={x.id} value={x.id}>{x.name}{x.price ? "" : " (prix inconnu)"}</option>)}
                  </Select>
                  <Input aria-label={`Quantité ${i + 1}`} inputMode="decimal" value={l.quantity} onChange={(e) => update(l.key, { quantity: e.target.value })} className="h-9 text-right text-[13px]" placeholder="0,250" />
                  <Select aria-label={`Unité ${i + 1}`} value={l.unit} onChange={(e) => update(l.key, { unit: e.target.value })} className="h-9 text-[13px]">{(it ? compatibleUnits(it.unit) : [l.unit]).map((u) => <option key={u}>{u}</option>)}</Select>
                  <span className="num text-right text-sm">{cost ? formatEUR(cost) : cost === null ? <span className="text-xs text-warning">prix ?</span> : "—"}</span>
                  <button type="button" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} className="grid h-8 w-8 place-items-center rounded-lg text-muted hover:text-danger" aria-label={`Retirer l'ingrédient ${i + 1}`}><Trash2 className="h-4 w-4" /></button>
                </div>
              );
            })}
            <Button type="button" variant="secondary" size="sm" onClick={add}><Plus className="h-4 w-4" /> Ajouter un ingrédient</Button>
          </div>
        )}
      </div>

      <div><Label htmlFor="r-method">Méthode, dressage, allergènes</Label><textarea id="r-method" rows={4} value={head.method} onChange={(e) => setHead({ ...head, method: e.target.value })} className="w-full rounded-lg border border-border bg-surface px-3 py-2 text-sm text-fg" /></div>

      <div className="flex flex-wrap items-start justify-between gap-6 border-t border-border pt-4">
        <dl className="grid grid-cols-[auto_auto] gap-x-6 gap-y-1 text-sm" aria-live="polite">
          <dt className="text-muted">Coût matière total</dt><dd className="num text-right">{preview?.totalCost ? formatEUR(preview.totalCost) : "Donnée manquante"}</dd>
          <dt className="font-medium">Coût par portion</dt><dd className="num text-right font-medium">{preview?.costPerPortion ? formatEUR(preview.costPerPortion) : "Donnée manquante"}</dd>
          <dt className="text-muted">Prix de vente HT</dt><dd className="num text-right">{preview?.sellingPriceHt ? formatEUR(preview.sellingPriceHt) : "—"}</dd>
          <dt className="font-medium">Food cost</dt><dd className="num text-right font-medium">{preview?.foodCostPct ? `${preview.foodCostPct.toString().replace(".", ",")} %` : "—"}</dd>
        </dl>
        <Button type="submit" disabled={pending}>{pending ? "Enregistrement…" : "Enregistrer la fiche"}</Button>
      </div>
      <div aria-live="polite">{state.message && <Alert tone={state.status === "success" ? "success" : "danger"} title={state.message} />}</div>
    </form>
  );
}
