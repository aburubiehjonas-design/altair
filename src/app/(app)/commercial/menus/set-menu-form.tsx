"use client";
import { useActionState, useMemo, useState } from "react";
import { Trash2 } from "lucide-react";
import { Money, formatEUR } from "@/lib/finance";
import { MENU_CATEGORIES, OCCASIONS, suggestedDates } from "@/lib/set-menus/rules";
import { IDLE } from "@/components/ui/action-form";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { Alert, Card, Input, Label, Select } from "@/components/ui/primitives";
import { saveSetMenuAction } from "./actions";

type Line = { label: string; description: string; unitPriceTtc: string; vatRate: string };
export interface SetMenuFormValue {
  establishmentId: string; name: string; category: string; occasion: string; description: string; lines: Line[];
  minGuests: string; maxGuests: string; availableFrom: string; availableTo: string; recipeIds: string[]; active: boolean;
}
const area = "min-h-32 w-full rounded-[10px] border border-border px-3 py-2 text-base text-fg lg:text-sm";
const VAT = ["10", "20", "5.5", "0"];
const PRESETS: Line[] = [
  { label: "Menu entrée, plat, dessert", description: "", unitPriceTtc: "", vatRate: "10" },
  { label: "Forfait boissons sans alcool", description: "", unitPriceTtc: "", vatRate: "10" },
  { label: "Accord mets et vins", description: "", unitPriceTtc: "", vatRate: "20" },
];

export function SetMenuForm({ id, initial, establishments, recipes, today }: {
  id: string | null; initial: SetMenuFormValue; establishments: { id: string; name: string }[]; recipes: { id: string; name: string }[]; today: string;
}) {
  const [v, setV] = useState(initial);
  const [state, action, pending] = useActionState(saveSetMenuAction, IDLE);
  const actionSubmit = useKeptSubmit(state, action);
  const set = <K extends keyof SetMenuFormValue>(k: K, x: SetMenuFormValue[K]) => setV((o) => ({ ...o, [k]: x }));
  const setLine = (i: number, patch: Partial<Line>) => setV((o) => ({ ...o, lines: o.lines.map((l, j) => (j === i ? { ...l, ...patch } : l)) }));
  const perPerson = useMemo(() => {
    try {
      const ok = v.lines.filter((l) => l.unitPriceTtc.trim());
      return ok.length ? ok.reduce((s: Money, l) => s.add(Money.of(l.unitPriceTtc.replace(/[\s€]/g, "").replace(",", "."))), Money.of("0")) : null;
    } catch { return null; }
  }, [v.lines]);
  const dated = suggestedDates(v.occasion, today);
  const payload = JSON.stringify({ ...v, occasion: v.occasion || null, lines: v.lines.filter((l) => l.label.trim() || l.unitPriceTtc.trim()) });

  return (
    <form action={action} onSubmit={actionSubmit} className="space-y-6">
      <input type="hidden" name="payload" value={payload} />
      {id && <input type="hidden" name="id" value={id} />}
      <div className="grid items-start gap-6 xl:grid-cols-2">
        <Card className="min-w-0">
          <h2 className="mb-4 text-[15px] font-semibold text-fg">Menu</h2>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <div className="sm:col-span-2"><Label htmlFor="m-name" required>Nom</Label><Input id="m-name" required maxLength={120} value={v.name} onChange={(e) => set("name", e.target.value)} placeholder="Ex. Menu Saint-Valentin, Menu séminaire" /></div>
            <div><Label htmlFor="m-cat">Catégorie</Label>
              <Select id="m-cat" value={v.category} onChange={(e) => set("category", e.target.value)}>{MENU_CATEGORIES.map((c) => <option key={c.code} value={c.code}>{c.label}</option>)}</Select>
              <p className="mt-1 text-[11px] text-muted">{MENU_CATEGORIES.find((c) => c.code === v.category)?.hint}</p></div>
            {establishments.length > 1 && <div><Label htmlFor="m-est">Établissement</Label>
              <Select id="m-est" value={v.establishmentId} onChange={(e) => set("establishmentId", e.target.value)}>{establishments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></div>}
            <div><Label htmlFor="m-occ">Occasion</Label>
              <Select id="m-occ" value={v.occasion} onChange={(e) => {
                const occasion = e.target.value; const d = suggestedDates(occasion, today);
                setV((o) => ({ ...o, occasion, ...(d && !o.availableFrom && !o.availableTo ? { availableFrom: d.from, availableTo: d.to } : {}), ...(occasion && o.category === "carte" ? { category: "evenement" } : {}) }));
              }}><option value="">Aucune</option>{OCCASIONS.map((o) => <option key={o.code} value={o.code}>{o.label}</option>)}</Select></div>
            <div className="sm:col-span-2"><Label htmlFor="m-desc">Composition (visible par les clients des groupes)</Label>
              <textarea id="m-desc" maxLength={2000} value={v.description} onChange={(e) => set("description", e.target.value)} className={area} placeholder={"Ex. Coupe de champagne\nFoie gras maison\nFilet de bœuf, gratin\nBûche du chef"} /></div>
          </div>
        </Card>
        <Card className="min-w-0">
          <h2 className="mb-4 text-[15px] font-semibold text-fg">Quand et pour qui</h2>
          <div className="grid grid-cols-2 gap-3">
            <div><Label htmlFor="m-from" required={v.category === "evenement"}>Proposé du</Label><Input id="m-from" type="date" value={v.availableFrom} onChange={(e) => set("availableFrom", e.target.value)} /></div>
            <div><Label htmlFor="m-to" required={v.category === "evenement"}>au</Label><Input id="m-to" type="date" value={v.availableTo} onChange={(e) => set("availableTo", e.target.value)} /></div>
            {dated && (dated.from !== v.availableFrom || dated.to !== v.availableTo) && (
              <button type="button" className="col-span-2 h-11 rounded-[10px] border border-dashed border-border-strong px-3 text-left text-xs font-medium text-muted hover:border-accent hover:bg-accent-soft hover:text-accent lg:h-8" onClick={() => setV((o) => ({ ...o, availableFrom: dated.from, availableTo: dated.to }))}>
                Utiliser les dates de l&apos;occasion : {dated.from.split("-").reverse().join("/")}{dated.to !== dated.from ? ` au ${dated.to.split("-").reverse().join("/")}` : ""}</button>
            )}
            <p className="col-span-2 text-[11px] text-muted">Sans dates, le menu est proposé toute l&apos;année. Avec des dates, il s&apos;active et se termine tout seul.</p>
            <div><Label htmlFor="m-min">Convives minimum</Label><Input id="m-min" type="number" inputMode="numeric" min={1} value={v.minGuests} onChange={(e) => set("minGuests", e.target.value)} /></div>
            <div><Label htmlFor="m-max">Convives maximum</Label><Input id="m-max" type="number" inputMode="numeric" min={1} value={v.maxGuests} onChange={(e) => set("maxGuests", e.target.value)} /></div>
            <label className="col-span-2 flex items-center gap-2 text-sm"><input type="checkbox" checked={v.active} onChange={(e) => set("active", e.target.checked)} />Menu actif (proposé aux demandes de groupe)</label>
          </div>
        </Card>
      </div>

      <Card className="min-w-0">
        <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
          <h2 className="text-[15px] font-semibold text-fg">Prix par personne <span className="text-sm font-normal text-muted">(lignes reprises dans le devis, TTC)</span></h2>
          <div className="flex flex-wrap gap-2">{PRESETS.map((p) => (
            <button key={p.label} type="button" className="h-11 rounded-[10px] border border-border bg-surface shadow-xs hover:border-border-strong hover:bg-surface-2 px-3 text-xs font-semibold lg:h-8"
              onClick={() => setV((o) => ({ ...o, lines: [...o.lines.filter((l) => l.label.trim() || l.unitPriceTtc.trim()), p].slice(0, 10) }))}>+ {p.label}</button>
          ))}</div>
        </div>
        <ul className="space-y-3">{v.lines.map((l, i) => (
          <li key={i} className="rounded-xl border border-border bg-surface-2/60 p-3 sm:p-4" data-menu-line={i}>
            <div className="grid grid-cols-[minmax(0,1fr)_minmax(0,1fr)_auto] gap-2 sm:grid-cols-[1fr_140px_120px_auto]">
              <div className="col-span-3 sm:col-span-1"><Label htmlFor={`ml-${i}-label`}>Désignation</Label><Input id={`ml-${i}-label`} maxLength={160} value={l.label} onChange={(e) => setLine(i, { label: e.target.value })} /></div>
              <div><Label htmlFor={`ml-${i}-price`}>Prix TTC / pers.</Label><Input id={`ml-${i}-price`} inputMode="decimal" value={l.unitPriceTtc} onChange={(e) => setLine(i, { unitPriceTtc: e.target.value })} placeholder="45,00" /></div>
              <div><Label htmlFor={`ml-${i}-vat`}>TVA</Label>
                <Select id={`ml-${i}-vat`} value={l.vatRate} onChange={(e) => setLine(i, { vatRate: e.target.value })}>{VAT.map((r) => <option key={r} value={r}>{r.replace(".", ",")} %</option>)}</Select></div>
              <div className="flex items-end justify-end">
                <button type="button" aria-label="Supprimer la ligne" disabled={v.lines.length === 1} className="grid h-11 w-11 place-items-center rounded-[10px] border border-border bg-surface text-danger shadow-xs hover:border-danger/40 hover:bg-danger/8 disabled:opacity-30 lg:h-9 lg:w-9" onClick={() => setV((o) => ({ ...o, lines: o.lines.filter((_, j) => j !== i) }))}><Trash2 className="h-4 w-4" aria-hidden /></button>
              </div>
              <div className="col-span-3 sm:col-span-4"><Input aria-label="Détail de la ligne" maxLength={500} value={l.description} onChange={(e) => setLine(i, { description: e.target.value })} placeholder="Détail (facultatif), repris dans le devis" /></div>
            </div>
          </li>
        ))}</ul>
        {v.lines.length < 10 && <button type="button" className="mt-3 h-11 rounded-[10px] border border-dashed border-border-strong px-4 text-sm font-medium text-muted hover:border-accent hover:bg-accent-soft hover:text-accent lg:h-9" onClick={() => setV((o) => ({ ...o, lines: [...o.lines, { label: "", description: "", unitPriceTtc: "", vatRate: "10" }] }))}>+ Ajouter une ligne</button>}
        <p className="mt-3 text-sm">Prix par personne : <span className="num font-semibold" data-menu-per-person>{perPerson ? formatEUR(perPerson) : "—"}</span> TTC</p>
      </Card>

      {recipes.length > 0 && (
        <Card className="min-w-0">
          <h2 className="mb-1 text-[15px] font-semibold text-fg">Fiches techniques du menu</h2>
          <p className="mb-3 text-xs text-muted">Une portion de chaque fiche par personne : ALTAIR estime le coût matière et le food cost du menu.</p>
          <div className="grid max-h-64 gap-1 overflow-y-auto sm:grid-cols-2 lg:grid-cols-3">{recipes.map((r) => (
            <label key={r.id} className="flex items-center gap-2 text-sm"><input type="checkbox" checked={v.recipeIds.includes(r.id)}
              onChange={(e) => set("recipeIds", e.target.checked ? [...v.recipeIds, r.id].slice(0, 20) : v.recipeIds.filter((x) => x !== r.id))} />{r.name}</label>
          ))}</div>
        </Card>
      )}

      <div className="space-y-2">
        <button type="submit" disabled={pending} className="inline-flex h-11 items-center justify-center rounded-[10px] bg-accent px-6 text-sm font-semibold text-white shadow-accent hover:bg-accent-strong disabled:cursor-not-allowed disabled:opacity-50">{pending ? "Enregistrement…" : id ? "Enregistrer le menu" : "Créer le menu"}</button>
        <div aria-live="polite">{state.status === "error" && state.message && <Alert tone="danger" title={state.message} />}</div>
      </div>
    </form>
  );
}
