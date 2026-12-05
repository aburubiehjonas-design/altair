"use client";
import { useActionState, useState } from "react";
import { Plus, Trash2 } from "lucide-react";
import { createReceptionAction } from "../actions";
import { Alert, Input, Label, Select } from "@/components/ui/primitives";
import type { FormState } from "@/components/ui/action-form";
import { useKeptSubmit } from "@/components/ui/kept-submit";

const idle: FormState = { status: "idle", message: null };
type Cat = { code: string; label: string; max: string | null; basis?: string | null };
type Line = { key: number; label: string; itemId: string | null; category: string; neg: boolean; temp: string; dlc: string; lot: string; qty: string; packagingOk: boolean; labelOk: boolean };
/** Aide à la saisie uniquement : la conformité officielle est recalculée par le serveur en Decimal. */
const num = (v: string) => Number(v.replace(",", "."));

export function ReceptionForm({ establishmentId, suppliers, items, categories, today }: {
  establishmentId: string; suppliers: { id: string; name: string }[]; items: { id: string; name: string }[]; categories: readonly Cat[]; today: string;
}) {
  const [s, action, pending] = useActionState(createReceptionAction, idle);
  const actionSubmit = useKeptSubmit(s, action);
  const [n, setN] = useState(1);
  const blank = (key: number): Line => ({ key, label: "", itemId: null, category: "frais", neg: false, temp: "", dlc: "", lot: "", qty: "", packagingOk: true, labelOk: true });
  const [lines, setLines] = useState<Line[]>([blank(0)]);
  const [supplierId, setSupplierId] = useState(suppliers[0]?.id ?? "");
  const [supplierName, setSupplierName] = useState("");
  const [deliveryNote, setDeliveryNote] = useState("");
  const [truckNeg, setTruckNeg] = useState(false);
  const [truck, setTruck] = useState("");
  const [vehicleClean, setVehicleClean] = useState<"" | "oui" | "non">("oui");
  const [decision, setDecision] = useState("accepte");
  const [correctiveAction, setCorrectiveAction] = useState("");
  const [comment, setComment] = useState("");
  const set = (key: number, patch: Partial<Line>) => setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const signed = (neg: boolean, v: string) => (v.trim() ? `${neg ? "-" : ""}${v.trim()}` : "");
  const problems = (l: Line) => {
    const max = categories.find((c) => c.code === l.category)?.max ?? null;
    const out: string[] = [];
    const t = signed(l.neg, l.temp);
    if (max !== null && !t) out.push("température à saisir");
    if (max !== null && t && num(t) > num(max)) out.push(`au-dessus de ${max.replace("-", "−")} °C`);
    if (l.dlc && l.dlc < today) out.push("DLC dépassée");
    if (!l.packagingOk) out.push("emballage");
    if (!l.labelOk) out.push("étiquetage");
    return out;
  };
  const nonConform = lines.some((l) => problems(l).some((p) => p !== "température à saisir")) || vehicleClean === "non";
  const payload = JSON.stringify({
    establishmentId, supplierId: supplierId === "__autre" ? null : supplierId || null, supplierName: supplierId === "__autre" || !supplierId ? supplierName : null,
    deliveryNote, truckTemperature: signed(truckNeg, truck), vehicleClean: vehicleClean === "" ? null : vehicleClean === "oui", decision, correctiveAction, comment,
    lines: lines.map((l) => ({ itemId: l.itemId, label: l.label, category: l.category, temperature: signed(l.neg, l.temp), dlc: l.dlc, lotNumber: l.lot, quantity: l.qty, packagingOk: l.packagingOk, labelOk: l.labelOk })),
  });
  const big = "h-12 text-base";
  return (
    <form action={action} onSubmit={actionSubmit} className="space-y-5">
      <input type="hidden" name="payload" value={payload} />
      <datalist id="rc-items">{items.map((i) => <option key={i.id} value={i.name} />)}</datalist>
      <section className="space-y-3 rounded-2xl border border-border bg-surface p-4 shadow-xs">
        <h2 className="text-[15px] font-semibold text-fg">Livraison</h2>
        <div>
          <Label htmlFor="rc-sup" required>Fournisseur</Label>
          <Select id="rc-sup" className={big} value={supplierId} onChange={(e) => setSupplierId(e.target.value)}>
            {suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}
            <option value="__autre">Autre fournisseur…</option>
          </Select>
          {(supplierId === "__autre" || !suppliers.length) && <Input className={`mt-2 ${big}`} aria-label="Nom du fournisseur" value={supplierName} onChange={(e) => setSupplierName(e.target.value)} placeholder="Nom du fournisseur" maxLength={120} />}
        </div>
        <div className="grid grid-cols-2 gap-3">
          <div><Label htmlFor="rc-bl">N° de bon de livraison</Label><Input id="rc-bl" className={big} value={deliveryNote} onChange={(e) => setDeliveryNote(e.target.value)} maxLength={80} /></div>
          <div>
            <Label htmlFor="rc-truck">T° du camion (°C)</Label>
            <div className="flex gap-1">
              <button type="button" onClick={() => setTruckNeg((v) => !v)} className="h-12 w-12 shrink-0 rounded-[10px] border border-border bg-surface-2 text-xl" aria-label="Changer le signe">{truckNeg ? "−" : "+"}</button>
              <Input id="rc-truck" className={big} inputMode="decimal" value={truck} onChange={(e) => { if (/^[-−]/.test(e.target.value)) setTruckNeg(true); setTruck(e.target.value.replace(/[^\d,.]/g, "")); }} placeholder="—" />
            </div>
          </div>
        </div>
        <fieldset className="min-w-0">
          <legend className="mb-1.5 text-[13px] font-medium text-fg">Camion propre, produits bien rangés ?</legend>
          <div className="flex gap-2">{(["oui", "non", ""] as const).map((v) => (
            <button key={v || "nc"} type="button" onClick={() => setVehicleClean(v)} aria-pressed={vehicleClean === v}
              className={`h-11 flex-1 rounded-[10px] border text-sm ${vehicleClean === v ? (v === "non" ? "border-danger bg-danger/10 text-danger" : "border-accent bg-accent-soft text-fg") : "border-border"}`}>{v === "oui" ? "Oui" : v === "non" ? "Non" : "Non vérifié"}</button>
          ))}</div>
        </fieldset>
      </section>

      <section className="space-y-3">
        <h2 className="text-[15px] font-semibold text-fg">Produits contrôlés</h2>
        {lines.map((l, i) => {
          const pb = problems(l);
          const bad = pb.some((p) => p !== "température à saisir");
          const cat = categories.find((c) => c.code === l.category);
          return (
            <div key={l.key} className={`space-y-3 rounded-2xl border bg-surface p-4 shadow-xs ${bad ? "border-danger" : "border-border"}`}>
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-muted">Produit {i + 1}</p>
                {lines.length > 1 && <button type="button" onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))} className="text-muted hover:text-danger" aria-label={`Retirer le produit ${i + 1}`}><Trash2 className="h-4 w-4" /></button>}
              </div>
              <Input className={big} list="rc-items" aria-label={`Produit ${i + 1}`} placeholder="Ex. Filet de bar, Crème 35 %" value={l.label} maxLength={160}
                onChange={(e) => set(l.key, { label: e.target.value, itemId: items.find((x) => x.name === e.target.value)?.id ?? null })} />
              <Select className={big} aria-label={`Catégorie du produit ${i + 1}`} value={l.category} onChange={(e) => {
                const c = categories.find((x) => x.code === e.target.value); set(l.key, { category: e.target.value, neg: c?.max !== null && c?.max !== undefined && num(c.max) < 0 });
              }}>{categories.map((c) => <option key={c.code} value={c.code}>{c.label}{c.max !== null ? ` (≤ ${c.max.replace("-", "−")} °C${c.basis === "arrete" ? ", arrêté" : c.basis === "etiquette" ? ", sauf étiquette" : ", référence"})` : ""}</option>)}</Select>
              <div className="grid grid-cols-2 gap-3">
                {cat?.max !== null && (
                  <div>
                    <Label htmlFor={`rc-t-${l.key}`} required>Température (°C)</Label>
                    <div className="flex gap-1">
                      <button type="button" onClick={() => set(l.key, { neg: !l.neg })} className="h-12 w-12 shrink-0 rounded-[10px] border border-border bg-surface-2 text-xl" aria-label="Changer le signe">{l.neg ? "−" : "+"}</button>
                      <Input id={`rc-t-${l.key}`} className={big} inputMode="decimal" value={l.temp} onChange={(e) => set(l.key, { temp: e.target.value.replace(/[^\d,.]/g, ""), ...(/^[-−]/.test(e.target.value) ? { neg: true } : {}) })} />
                    </div>
                  </div>
                )}
                <div><Label htmlFor={`rc-dlc-${l.key}`}>DLC / DDM</Label><Input id={`rc-dlc-${l.key}`} type="date" className={big} value={l.dlc} onChange={(e) => set(l.key, { dlc: e.target.value })} /></div>
                <div className="odd:last:col-span-2"><Label htmlFor={`rc-lot-${l.key}`}>N° de lot</Label><Input id={`rc-lot-${l.key}`} className={big} value={l.lot} maxLength={60} onChange={(e) => set(l.key, { lot: e.target.value })} /></div>
                {l.itemId && l.dlc && (
                  <div><Label htmlFor={`rc-q-${l.key}`}>Quantité reçue (unité de stock)</Label><Input id={`rc-q-${l.key}`} className={big} inputMode="decimal" value={l.qty} maxLength={20} onChange={(e) => set(l.key, { qty: e.target.value.replace(/[^\d,.]/g, "") })} placeholder="Ajoute le lot à Stocks › Dates limites" /></div>
                )}
              </div>
              <div className="flex flex-wrap gap-4 text-sm">
                <label className="flex items-center gap-2"><input type="checkbox" className="h-5 w-5 shrink-0 appearance-none rounded-md border-2 border-border-strong bg-field checked:border-accent checked:bg-accent checked:shadow-[inset_0_0_0_3px_var(--field)]" checked={l.packagingOk} onChange={(e) => set(l.key, { packagingOk: e.target.checked })} />Emballage intact</label>
                <label className="flex items-center gap-2"><input type="checkbox" className="h-5 w-5 shrink-0 appearance-none rounded-md border-2 border-border-strong bg-field checked:border-accent checked:bg-accent checked:shadow-[inset_0_0_0_3px_var(--field)]" checked={l.labelOk} onChange={(e) => set(l.key, { labelOk: e.target.checked })} />Étiquetage lisible</label>
              </div>
              {pb.length > 0 && <p className={`text-xs ${bad ? "text-danger" : "text-muted"}`}>{bad ? "Non conforme : " : ""}{pb.join(", ")}</p>}
            </div>
          );
        })}
        <button type="button" onClick={() => { setLines((ls) => [...ls, blank(n)]); setN(n + 1); }} className="flex h-12 w-full items-center justify-center gap-2 rounded-xl border border-dashed border-border-strong text-sm text-muted hover:text-fg">
          <Plus className="h-4 w-4" aria-hidden />Ajouter un produit
        </button>
      </section>

      <section className="space-y-3 rounded-2xl border border-border bg-surface p-4 shadow-xs">
        <h2 className="text-[15px] font-semibold text-fg">Décision</h2>
        <div className="grid gap-2 sm:grid-cols-3">{[["accepte", "Acceptée"], ["accepte_reserve", "Avec réserves"], ["refuse", "Refusée"]].map(([v, label]) => (
          <button key={v} type="button" onClick={() => setDecision(v!)} aria-pressed={decision === v}
            className={`h-12 rounded-[10px] border text-sm font-medium ${decision === v ? (v === "refuse" ? "border-danger bg-danger/10 text-danger" : v === "accepte" ? "border-success bg-success/10 text-success" : "border-warning bg-warning/10 text-warning") : "border-border"}`}>{label}</button>
        ))}</div>
        {nonConform && <Alert tone="warning" title="Non-conformité : choisissez « Avec réserves » ou « Refusée » et indiquez l'action corrective." />}
        <div><Label htmlFor="rc-action" required={nonConform}>Action corrective</Label><Input id="rc-action" className={big} value={correctiveAction} onChange={(e) => setCorrectiveAction(e.target.value)} maxLength={1000} placeholder="Ex. produit refusé et repris par le livreur, avoir demandé" /></div>
        <div><Label htmlFor="rc-comment">Commentaire</Label><Input id="rc-comment" className={big} value={comment} onChange={(e) => setComment(e.target.value)} maxLength={1000} /></div>
        <div>
          <Label htmlFor="rc-photo">Photo (facultative)</Label>
          <input id="rc-photo" name="photo" type="file" accept="image/jpeg,image/png,image/webp" capture="environment" data-reception-photo
            className="block w-full rounded-[10px] border border-border bg-field px-3 py-3 text-sm text-fg file:mr-3 file:rounded-lg file:border-0 file:bg-accent-soft file:px-3 file:py-2 file:text-sm file:font-semibold file:text-accent" />
        </div>
      </section>
      <div aria-live="polite">{s.message && <Alert tone="danger" title={s.message} />}</div>
      <button type="submit" disabled={pending} className="h-14 w-full rounded-xl bg-accent text-base font-semibold text-white hover:bg-accent-strong disabled:opacity-50 shadow-accent">{pending ? "Enregistrement…" : "Enregistrer le contrôle"}</button>
    </form>
  );
}
