"use client";
import { useActionState, useEffect, useMemo, useState } from "react";
import { Search } from "lucide-react";
import { saveCountsAction, type StockState } from "../../actions";
import { Alert, Button } from "@/components/ui/primitives";
import { Stepper } from "@/components/ui/stepper";
import { cn } from "@/components/ui/cn";
import { D, Money, formatEUR } from "@/lib/finance";
import { INVENTORY_GROUPS } from "@/lib/stock/inventory-groups";
import { BarcodeScan } from "@/components/stock/barcode-scan";
import { frNum, isNum, normNum, packTotal, splitPacks } from "@/lib/ui/quantity-input";
import { useKeptSubmit } from "@/components/ui/kept-submit";

export type CountRow = {
  itemId: string; name: string; unit: string; category: string; categoryLabel: string;
  family: string | null; zone: string | null; packLabel: string | null; packSize: string | null;
  /** Quantité déjà enregistrée dans le brouillon (unités de stock), "" si non compté. */
  quantity: string;
  /** Stock théorique à la date du comptage (null = inconnu, aucun inventaire validé avant). */
  theoretical: string | null;
  /** Attendu selon les ventes × fiches (estimation) ; null si le produit n'est couvert par aucune fiche ou sans ventes. */
  expected?: string | null;
  lastPrice: string | null;
  /** Dernier prix HT par unité de stock (chiffrage estimé pendant le comptage), null si aucun prix. */
  unitPrice?: string | null;
  /** Code-barres normalisé du produit (scan). */
  barcode: string | null;
};
type Entry = { packs: string; units: string };
type GroupBy = "famille" | "zone";

const idle: StockState = { status: "idle", message: null };
const storageKey = (id: string) => `altair.inventaire.${id}`;

function readBackup(id: string): Record<string, Entry> | null {
  try { const raw = window.localStorage.getItem(storageKey(id)); return raw ? JSON.parse(raw) as Record<string, Entry> : null; } catch { return null; }
}
function writeBackup(id: string, v: Record<string, Entry> | null) {
  try { if (v) window.localStorage.setItem(storageKey(id), JSON.stringify(v)); else window.localStorage.removeItem(storageKey(id)); } catch { /* stockage indisponible : la sauvegarde locale est un confort */ }
}

/** Saisie du comptage pensée pour le téléphone : grands boutons − / +, colis + unités, filtres, progression. */
export function CountForm({ id, rows }: { id: string; rows: CountRow[] }) {
  const [s, a, p] = useActionState(saveCountsAction, idle);
  const aSubmit = useKeptSubmit(s, a);
  const initial = useMemo(() => Object.fromEntries(rows.map((r) => [r.itemId, r.quantity ? splitPacks(normNum(r.quantity), r.packSize) : { packs: "", units: "" }])), [rows]);
  const [entries, setEntries] = useState<Record<string, Entry>>(initial);
  const [backup, setBackup] = useState<Record<string, Entry> | null>(null);
  const [cat, setCat] = useState<string>("");
  const [groupBy, setGroupBy] = useState<GroupBy>("famille");
  const [q, setQ] = useState("");
  const [onlyTodo, setOnlyTodo] = useState(false);
  const [scan, setScan] = useState<{ tone: "success" | "warning"; text: string } | null>(null);
  const onScan = (code: string) => {
    const r = rows.find((x) => x.barcode === code);
    if (!r) { setScan({ tone: "warning", text: `Code ${code} inconnu : ajoutez-le sur la fiche du produit (Stocks › Produits) pour le retrouver au prochain scan.` }); return; }
    setCat(""); setOnlyTodo(false); setQ(r.name);
    setScan({ tone: "success", text: `${r.name} : saisissez la quantité comptée.` });
  };

  // Saisie non enregistrée retrouvée sur cet appareil (onglet fermé, batterie…).
  useEffect(() => {
    const b = readBackup(id);
    if (b && JSON.stringify(b) !== JSON.stringify(initial)) setBackup(b);
  }, [id, initial]);
  useEffect(() => { if (s.status === "success") writeBackup(id, null); }, [s, id]);

  const set = (itemId: string, patch: Partial<Entry>) => setEntries((v) => {
    const next = { ...v, [itemId]: { ...(v[itemId] ?? { packs: "", units: "" }), ...patch } };
    writeBackup(id, next);
    return next;
  });

  const totalOf = (r: CountRow) => { const e = entries[r.itemId]; return e ? packTotal(e.packs, e.units, r.packSize) : null; };
  const invalidOf = (r: CountRow) => { const e = entries[r.itemId]; return !!e && ((e.packs.trim() !== "" && !isNum(e.packs)) || (e.units.trim() !== "" && !isNum(e.units))); };
  const counted = rows.filter((r) => totalOf(r) !== null).length;
  const invalid = rows.some(invalidOf);

  const categories = useMemo(() => { const m = new Map(rows.map((r) => [r.category, r.categoryLabel])); return INVENTORY_GROUPS.filter((g) => m.has(g.code)).map((g) => [g.code, g.label] as const); }, [rows]);
  // Chiffrage estimé pendant le comptage (dernier prix connu) ; la valeur définitive est calculée à la validation.
  const estimate = useMemo(() => {
    const by = new Map<string, D>(); let total = new D(0); let noPrice = 0;
    for (const r of rows) {
      const t = totalOf(r); if (t === null) continue;
      if (!r.unitPrice) { noPrice += 1; continue; }
      const v = t.times(r.unitPrice);
      by.set(r.category, (by.get(r.category) ?? new D(0)).plus(v)); total = total.plus(v);
    }
    return { by, total, noPrice };
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [rows, entries]);
  const eur = (d: D) => formatEUR(Money.of(d.toDecimalPlaces(2, D.ROUND_HALF_UP).toFixed(2)));
  const needle = q.trim().toLowerCase();
  const shown = rows.filter((r) => (!cat || r.category === cat) && (!onlyTodo || totalOf(r) === null)
    && (!needle || r.name.toLowerCase().includes(needle) || (r.family ?? "").toLowerCase().includes(needle)));
  const groups = new Map<string, CountRow[]>();
  for (const r of shown) {
    const key = (groupBy === "zone" ? r.zone : r.family) ?? (groupBy === "zone" ? "Sans zone de stockage" : "Sans famille");
    const k = cat ? key : `${r.categoryLabel} · ${key}`;
    groups.set(k, [...(groups.get(k) ?? []), r]);
  }
  const ordered = [...groups.entries()].sort(([x], [y]) => x.localeCompare(y, "fr"));

  return (
    <form action={a} onSubmit={aSubmit} className="space-y-4">
      <input type="hidden" name="id" value={id} />
      {rows.map((r) => { const t = totalOf(r); return <input key={r.itemId} type="hidden" name={`q:${r.itemId}`} value={t === null ? "" : t.toString()} />; })}

      {backup && (
        <Alert tone="warning" title="Une saisie non enregistrée a été retrouvée sur cet appareil">
          <div className="mt-2 flex flex-wrap gap-2">
            <Button type="button" size="sm" onClick={() => { setEntries(backup); setBackup(null); }}>Reprendre cette saisie</Button>
            <Button type="button" size="sm" variant="ghost" onClick={() => { writeBackup(id, null); setBackup(null); }}>L&apos;ignorer</Button>
          </div>
        </Alert>
      )}

      <div className="space-y-3">
        <div className="flex flex-wrap items-start gap-2">
        <div className="relative min-w-0 flex-1">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-muted" aria-hidden />
          <input aria-label="Rechercher un produit" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechercher un produit ou une famille"
            className="h-11 w-full rounded-[10px] border border-border pl-9 pr-3 text-sm text-fg shadow-xs placeholder:text-muted lg:h-10" />
        </div>
        <BarcodeScan onCode={onScan} label="Scanner" />
        </div>
        {scan && <div aria-live="polite" data-scan-result><Alert tone={scan.tone} title={scan.text} /></div>}
        <div className="-mx-1 flex gap-2 overflow-x-auto px-1 pb-1" role="group" aria-label="Catégorie">
          {[["", "Tout"] as const, ...categories].map(([code, label]) => (
            <button key={code || "all"} type="button" onClick={() => setCat(code)} aria-pressed={cat === code}
              className={cn("h-9 shrink-0 rounded-full border px-3.5 text-[13px] font-semibold touch-manipulation", cat === code ? "border-accent bg-accent-soft text-accent" : "border-border bg-surface text-muted hover:border-border-strong hover:text-fg")}>
              {label}
            </button>
          ))}
        </div>
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-[13px]">
          <label className="flex items-center gap-2"><input type="checkbox" checked={onlyTodo} onChange={(e) => setOnlyTodo(e.target.checked)} className="h-4 w-4 accent-[var(--accent)]" /> Seulement les produits non comptés</label>
          <span className="flex items-center gap-2 text-muted">Regrouper par
            <select aria-label="Regrouper par" value={groupBy} onChange={(e) => setGroupBy(e.target.value as GroupBy)} className="h-8 rounded-[10px] border border-border px-2 text-[13px] text-fg">
              <option value="famille">famille</option><option value="zone">zone de stockage</option>
            </select>
          </span>
        </div>
      </div>

      {!shown.length && <p className="rounded-2xl border border-dashed border-border-strong bg-surface/60 px-4 py-10 text-center text-sm text-muted">{onlyTodo ? "Tous les produits affichés sont comptés." : "Aucun produit ne correspond."}</p>}

      <div className="space-y-5">
        {ordered.map(([title, list]) => {
          const done = list.filter((r) => totalOf(r) !== null).length;
          return (
            <section key={title} aria-label={title}>
              <header className="mb-1.5 flex items-baseline justify-between gap-3">
                <h3 className="text-xs font-semibold uppercase tracking-wider text-accent">{title}</h3>
                <span className={cn("num text-[11px]", done === list.length ? "text-success" : "text-muted")}>{done} / {list.length}</span>
              </header>
              <ul className="divide-y divide-border/70 overflow-hidden rounded-2xl border border-border bg-surface shadow-xs">
                {list.map((r) => <CountLine key={r.itemId} r={r} entry={entries[r.itemId] ?? { packs: "", units: "" }} total={totalOf(r)} invalid={invalidOf(r)} onChange={(patch) => set(r.itemId, patch)} />)}
              </ul>
            </section>
          );
        })}
      </div>

      <div className="grid grid-cols-2 gap-2 lg:grid-cols-4" data-count-estimate aria-label="Chiffrage estimé">
        <div className="rounded-xl border border-accent/30 bg-accent-soft px-3 py-2"><p className="text-[11px] font-semibold uppercase tracking-wider text-accent">Inventaire complet</p><p className="num text-sm font-bold">{eur(estimate.total)} HT</p></div>
        {INVENTORY_GROUPS.map((g) => (
          <div key={g.code} className="rounded-xl border border-border bg-surface px-3 py-2" data-estimate={g.code}><p className="text-[11px] font-semibold uppercase tracking-wider text-muted">{g.label}</p><p className="num text-sm font-bold">{eur(estimate.by.get(g.code) ?? new D(0))} HT</p></div>
        ))}
      </div>
      <p className="text-xs text-muted">Chiffrage estimé au dernier prix connu{estimate.noPrice ? ` (${estimate.noPrice} produit${estimate.noPrice > 1 ? "s" : ""} compté${estimate.noPrice > 1 ? "s" : ""} sans prix)` : ""} ; la valeur définitive est calculée à la validation.</p>

      <p className="text-xs text-muted">Case vide = produit non compté. Saisissez 0 pour un produit absent du stock.</p>

      <div className="sticky bottom-[var(--tabbar-h)] z-10 -mx-5 border-t border-border bg-surface/95 px-5 py-3 backdrop-blur">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="min-w-40 flex-1">
            <p className="num text-sm font-medium">{counted} / {rows.length} produits comptés</p>
            <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-surface-3" aria-hidden><div className="h-full rounded-full bg-accent transition-[width]" style={{ width: `${rows.length ? Math.round((counted / rows.length) * 100) : 0}%` }} /></div>
          </div>
          <div className="flex gap-2">
            <Button type="submit" name="intent" value="save" variant="secondary" disabled={p || invalid}>Enregistrer le brouillon</Button>
            <Button type="submit" name="intent" value="validate" disabled={p || invalid || !counted}>Valider l&apos;inventaire</Button>
          </div>
        </div>
        {invalid && <p className="mt-2 text-xs text-danger">Une quantité est invalide (ex. 2,5).</p>}
        <div aria-live="polite" className="empty:hidden mt-2">{s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}</div>
      </div>
      <p className="text-xs text-muted">La validation valorise chaque produit selon la méthode choisie (dernier prix, CUMP ou FIFO) à la date du comptage, puis fige l&apos;inventaire.</p>
    </form>
  );
}

function CountLine({ r, entry, total, invalid, onChange }: { r: CountRow; entry: Entry; total: D | null; invalid: boolean; onChange: (p: Partial<Entry>) => void }) {
  const ref = r.expected ?? r.theoretical;
  const gap = total !== null && ref != null ? total.minus(ref) : null;
  const pack = r.packSize ? `${r.packLabel ?? "Colis"} de ${frNum(r.packSize)} ${r.unit}` : null;
  return (
    <li className={cn("flex flex-col gap-2 px-3 py-2.5 sm:flex-row sm:items-center sm:gap-4", total !== null && "bg-success/5")}>
      <div className="min-w-0 flex-1">
        <p className="font-medium leading-snug">{r.name}</p>
        <p className="mt-0.5 text-xs text-muted">
          Théorique : {r.theoretical === null ? "inconnu" : `${frNum(r.theoretical)} ${r.unit}`}
          {r.expected != null && <span className="ml-1.5" title="Stock théorique moins la consommation des ventes de caisse d'après les fiches (estimation)">· attendu selon les ventes : {frNum(r.expected)} {r.unit}</span>}
          {gap !== null && !gap.isZero() && <span className={cn("ml-1.5 font-medium", gap.lt(0) ? "text-warning" : "text-info")}>écart {gap.gt(0) ? "+" : "−"}{frNum(gap.abs())} {r.unit}</span>}
          {r.lastPrice ? <span className="ml-1.5">· {r.lastPrice}</span> : <span className="ml-1.5 text-warning">· aucun prix</span>}
        </p>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        {pack && (
          <div>
            <p className="mb-1 text-[11px] uppercase tracking-wider text-muted">{pack}</p>
            <Stepper label={`Colis ${r.name}`} value={entry.packs} onChange={(v) => onChange({ packs: v })} invalid={invalid && entry.packs !== "" && !isNum(entry.packs)} />
          </div>
        )}
        <div>
          {pack && <p className="mb-1 text-[11px] uppercase tracking-wider text-muted">+ au détail</p>}
          <Stepper label={`Quantité ${r.name}`} value={entry.units} onChange={(v) => onChange({ units: v })} unit={r.unit} invalid={invalid && entry.units !== "" && !isNum(entry.units)} />
        </div>
        {pack && total !== null && <p className="num pb-3 text-xs text-muted lg:pb-2">= {frNum(total)} {r.unit}</p>}
      </div>
    </li>
  );
}
