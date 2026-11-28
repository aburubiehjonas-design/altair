"use client";
import { useActionState, useMemo, useState } from "react";
import { Printer } from "lucide-react";
import { cancelOrderAction, createOrderAction, receiveOrderAction, saveOrderAction, type OrderState } from "./actions";
import { Alert, Badge, Button, Input, Label, Select } from "@/components/ui/primitives";
import { D, Money, deliveryFee, formatEUR, type DeliveryFeeRule } from "@/lib/finance";

const idle: OrderState = { status: "idle", message: null };
const Result = ({ s }: { s: OrderState }) => <div aria-live="polite">{s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}</div>;
const norm = (v: string) => v.replace(/[\s €]/g, "").replace(",", ".");
const okNum = (v: string) => /^\d+(\.\d+)?$/.test(norm(v));
const fmtQ = (v: string | D) => new D(v).toDecimalPlaces(4).toString().replace(".", ",");

export function NewOrderForm({ establishments, suppliers, defaults }: { establishments: { id: string; name: string }[]; suppliers: { id: string; name: string; cutoff: string | null; lead: number | null }[]; defaults: { establishmentId: string; supplierId: string; expectedDate: string } }) {
  const [s, a, p] = useActionState(createOrderAction, idle);
  const [sup, setSup] = useState(defaults.supplierId);
  const cur = suppliers.find((x) => x.id === sup);
  return (
    <form action={a} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div><Label htmlFor="o-sup" required>Fournisseur</Label><Select id="o-sup" name="supplierId" value={sup} onChange={(e) => setSup(e.target.value)}>{suppliers.map((x) => <option key={x.id} value={x.id}>{x.name}</option>)}</Select>
          {cur && (cur.cutoff || cur.lead !== null) && <p className="mt-1 text-[11px] text-muted">{cur.cutoff ? `Commande avant ${cur.cutoff}` : ""}{cur.cutoff && cur.lead !== null ? " · " : ""}{cur.lead !== null ? `livraison en ${cur.lead} j` : ""}</p>}</div>
        <div><Label htmlFor="o-est" required>Établissement</Label><Select id="o-est" name="establishmentId" defaultValue={defaults.establishmentId}>{establishments.map((e) => <option key={e.id} value={e.id}>{e.name}</option>)}</Select></div>
        <div><Label htmlFor="o-date" required>Livraison souhaitée le</Label><Input id="o-date" type="date" name="expectedDate" defaultValue={defaults.expectedDate} required /></div>
        <div><Label htmlFor="o-comment">Commentaire pour le fournisseur</Label><Input id="o-comment" name="comment" placeholder="Ex. livrer avant 10 h" /></div>
      </div>
      <Button type="submit" disabled={p || !suppliers.length}>{p ? "Création…" : "Continuer"}</Button>
      <Result s={s} />
    </form>
  );
}

export type CatalogRow = {
  itemId: string; name: string; unit: string; family: string | null; supplierRef: string | null; packLabel: string | null; packSize: string | null;
  stock: string | null; incoming: string; status: string; price: string | null; priceSource: string | null; suggested: string | null;
};

export function OrderEditor({ orderId, catalog, others, initial, supplier }: {
  orderId: string; catalog: CatalogRow[]; others: CatalogRow[];
  initial: { expectedDate: string; comment: string; lines: { itemId: string; amount: string; unitPriceHt: string }[] };
  supplier: { minOrderHt: string | null; cutoff: string | null; fee: DeliveryFeeRule };
}) {
  const [s, a, p] = useActionState(saveOrderAction, idle);
  const [head, setHead] = useState({ expectedDate: initial.expectedDate, comment: initial.comment });
  const startRows = useMemo(() => {
    const extra = others.filter((o) => initial.lines.some((l) => l.itemId === o.itemId));
    return [...catalog, ...extra];
  }, [catalog, others, initial.lines]);
  const [rows, setRows] = useState<CatalogRow[]>(startRows);
  const [values, setValues] = useState<Record<string, { amount: string; price: string }>>(() => Object.fromEntries([
    ...startRows.map((r) => [r.itemId, { amount: "", price: r.price ? fmtQ(r.price) : "" }]),
    ...initial.lines.map((l) => [l.itemId, { amount: fmtQ(l.amount), price: fmtQ(l.unitPriceHt) }]),
  ]));
  const [q, setQ] = useState("");
  const [onlyFilled, setOnlyFilled] = useState(false);
  const [toAdd, setToAdd] = useState("");
  const set = (id: string, patch: Partial<{ amount: string; price: string }>) => setValues((v) => ({ ...v, [id]: { ...(v[id] ?? { amount: "", price: "" }), ...patch } }));

  const lineHt = (r: CatalogRow) => {
    const v = values[r.itemId];
    if (!v || !okNum(v.amount) || !okNum(v.price) || new D(norm(v.amount)).isZero()) return null;
    const qty = new D(norm(v.amount)).times(r.packSize ?? "1");
    return Money.of(qty.times(norm(v.price))).round();
  };
  const filled = rows.filter((r) => lineHt(r));
  const linesHt = Money.sum(filled.map((r) => lineHt(r)!));
  let fee = Money.zero();
  try { fee = filled.length ? deliveryFee(supplier.fee, linesHt) : Money.zero(); } catch { /* paliers invalides : affichés sur la fiche fournisseur */ }
  const below = supplier.minOrderHt ? linesHt.amount.lt(supplier.minOrderHt) : false;
  const invalid = rows.some((r) => { const v = values[r.itemId]; return v && v.amount !== "" && (!okNum(v.amount) || !okNum(v.price)); });
  const payload = JSON.stringify({ ...head, lines: rows.filter((r) => values[r.itemId]?.amount && okNum(values[r.itemId]!.amount) && !new D(norm(values[r.itemId]!.amount)).isZero())
    .map((r) => ({ itemId: r.itemId, amount: norm(values[r.itemId]!.amount), unitPriceHt: norm(values[r.itemId]!.price || "0") })) });
  const shown = rows.filter((r) => (!q || r.name.toLowerCase().includes(q.toLowerCase()) || (r.supplierRef ?? "").toLowerCase().includes(q.toLowerCase())) && (!onlyFilled || lineHt(r)));
  const loadSuggestions = () => setValues((v) => {
    const n = { ...v };
    for (const r of rows) if (r.suggested && !(n[r.itemId]?.amount)) n[r.itemId] = { amount: fmtQ(r.suggested), price: n[r.itemId]?.price || (r.price ? fmtQ(r.price) : "") };
    return n;
  });
  const addOther = () => {
    const o = others.find((x) => x.itemId === toAdd);
    if (!o || rows.some((r) => r.itemId === o.itemId)) return;
    setRows((rs) => [...rs, o]);
    set(o.itemId, { amount: "", price: o.price ? fmtQ(o.price) : "" });
    setToAdd("");
  };
  const suggestions = rows.filter((r) => r.suggested).length;

  return (
    <form action={a} className="space-y-5">
      <input type="hidden" name="id" value={orderId} />
      <input type="hidden" name="payload" value={payload} />
      <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
        <div><Label htmlFor="e-date" required>Livraison souhaitée</Label><Input id="e-date" type="date" value={head.expectedDate} onChange={(e) => setHead({ ...head, expectedDate: e.target.value })} /></div>
        <div><Label htmlFor="e-comment">Commentaire pour le fournisseur</Label><Input id="e-comment" value={head.comment} onChange={(e) => setHead({ ...head, comment: e.target.value })} /></div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={loadSuggestions} disabled={!suggestions} title="Stock cible − stock − en cours de livraison, arrondi au colis">Charger les recommandations ({suggestions})</Button>
        <Button type="button" variant="secondary" size="sm" onClick={() => setOnlyFilled((x) => !x)}>{onlyFilled ? "Afficher tous les produits" : "Masquer les produits sans quantité"}</Button>
        <Input aria-label="Rechercher un produit" value={q} onChange={(e) => setQ(e.target.value)} placeholder="Rechercher un produit" className="h-9 w-56 text-[13px]" />
      </div>
      {!rows.length && <Alert tone="info" title="Aucun produit rattaché à ce fournisseur">Choisissez-le comme fournisseur habituel sur vos fiches produit, ou ajoutez un produit ci-dessous.</Alert>}
      {rows.length > 0 && (
        <div className="overflow-x-auto rounded-lg border border-border">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="bg-surface-2 text-[11px] uppercase tracking-wider text-muted">
              <tr><th className="px-3 py-2 text-left">Produit</th><th className="px-2 text-right">En stock</th><th className="px-2 text-right">En livraison</th><th className="px-2 text-right">Conseillé</th><th className="px-2 text-left">Quantité commandée</th><th className="px-2 text-left">Prix HT / unité</th><th className="px-3 text-right">Montant HT</th></tr>
            </thead>
            <tbody>
              {shown.map((r) => {
                const v = values[r.itemId] ?? { amount: "", price: "" };
                const ht = lineHt(r);
                return (
                  <tr key={r.itemId} className={`border-t border-border/60 ${ht ? "bg-success/5" : ""}`}>
                    <td className="px-3 py-1.5"><span className="font-medium">{r.name}</span>{r.supplierRef && <span className="ml-2 text-[11px] text-muted">{r.supplierRef}</span>}{r.family && <p className="text-[11px] text-muted">{r.family}</p>}</td>
                    <td className="num px-2 text-right">{r.stock === null ? <span className="text-[11px] text-muted">inconnu</span> : <span className={r.status === "rupture" ? "text-danger" : r.status === "sous_minimum" ? "text-warning" : ""}>{fmtQ(r.stock)} {r.unit}</span>}</td>
                    <td className="num px-2 text-right text-muted">{new D(r.incoming).isZero() ? "—" : `${fmtQ(r.incoming)} ${r.unit}`}</td>
                    <td className="num px-2 text-right">{r.suggested ? `${fmtQ(r.suggested)} ${r.packSize ? r.packLabel ?? "colis" : r.unit}` : "—"}</td>
                    <td className="px-2 py-1.5"><div className="flex items-center gap-2">
                      <Input aria-label={`Quantité ${r.name}`} value={v.amount} onChange={(e) => set(r.itemId, { amount: e.target.value })} inputMode="decimal" className="h-8 w-20 text-right" placeholder="0" />
                      <span className="text-xs text-muted">{r.packSize ? `${r.packLabel ?? "colis"} × ${fmtQ(r.packSize)} ${r.unit}` : r.unit}</span>
                    </div></td>
                    <td className="px-2"><div className="flex items-center gap-1">
                      <Input aria-label={`Prix ${r.name}`} value={v.price} onChange={(e) => set(r.itemId, { price: e.target.value })} inputMode="decimal" className="h-8 w-24 text-right" placeholder="0,00" />
                      {r.priceSource === "catalogue" && <span className="text-[10px] text-muted" title="Prix catalogue">cat.</span>}
                    </div></td>
                    <td className="num px-3 text-right">{ht ? formatEUR(ht) : ""}</td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {others.length > 0 && (
        <div className="flex flex-wrap items-end gap-2">
          <div><Label htmlFor="e-add">Ajouter un autre produit</Label><Select id="e-add" value={toAdd} onChange={(e) => setToAdd(e.target.value)} className="h-9 w-64 text-[13px]"><option value="">Choisir…</option>{others.filter((o) => !rows.some((r) => r.itemId === o.itemId)).map((o) => <option key={o.itemId} value={o.itemId}>{o.name}</option>)}</Select></div>
          <Button type="button" variant="secondary" size="sm" onClick={addOther} disabled={!toAdd}>Ajouter</Button>
        </div>
      )}
      <div className="flex flex-wrap items-start justify-between gap-6 border-t border-border pt-4">
        <dl className="grid grid-cols-[auto_auto] gap-x-6 gap-y-1 text-sm" aria-live="polite">
          <dt className="text-muted">Produits ({filled.length})</dt><dd className="num text-right">{formatEUR(linesHt)}</dd>
          <dt className="text-muted">Frais de livraison</dt><dd className="num text-right">{formatEUR(fee)}</dd>
          <dt className="font-semibold">Total HT</dt><dd className="num text-right font-semibold">{formatEUR(linesHt.add(fee))}</dd>
          {supplier.minOrderHt && <><dt className="text-muted">Minimum de commande</dt><dd className="num text-right">{below ? <Badge tone="danger">{formatEUR(Money.of(supplier.minOrderHt))} non atteint</Badge> : <Badge tone="success">atteint</Badge>}</dd></>}
          {supplier.cutoff && <><dt className="text-muted">Heure limite</dt><dd className="text-right">{supplier.cutoff}</dd></>}
        </dl>
        <div className="flex flex-wrap gap-2">
          <Button type="submit" name="intent" value="save" variant="secondary" disabled={p || invalid}>Enregistrer le brouillon</Button>
          <Button type="submit" name="intent" value="send" disabled={p || invalid || !filled.length}>Valider la commande</Button>
        </div>
      </div>
      {invalid && <p className="text-xs text-danger">Une quantité ou un prix est invalide (ex. 2,5).</p>}
      <Result s={s} />
    </form>
  );
}

export function ReceptionForm({ orderId, lines, today }: { orderId: string; today: string; lines: { id: string; name: string; unit: string; quantity: string; unitPriceHt: string; packs: string | null; packLabel: string | null }[] }) {
  const [s, a, p] = useActionState(receiveOrderAction, idle);
  const [vals, setVals] = useState(() => Object.fromEntries(lines.map((l) => [l.id, { q: fmtQ(l.quantity), p: fmtQ(l.unitPriceHt) }])));
  const total = Money.sum(lines.map((l) => { const v = vals[l.id]!; return okNum(v.q) && okNum(v.p) ? Money.of(new D(norm(v.q)).times(norm(v.p))).round() : Money.zero(); }));
  const ordered = Money.sum(lines.map((l) => Money.of(new D(l.quantity).times(l.unitPriceHt)).round()));
  const now = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }).format(new Date());
  const quarter = (() => { const [h, m] = now.split(":").map(Number); const mm = Math.floor((m ?? 0) / 15) * 15; return `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`; })();
  return (
    <form action={a} className="space-y-4">
      <input type="hidden" name="id" value={orderId} />
      <div className="grid gap-4 sm:grid-cols-4">
        <div><Label htmlFor="r-date" required>Date de réception</Label><Input id="r-date" type="date" name="receivedDate" defaultValue={today} max={today} required /></div>
        <div><Label htmlFor="r-time">Heure</Label><Input id="r-time" type="time" name="receivedTime" step={900} defaultValue={quarter} /></div>
        <div><Label htmlFor="r-bl">N° de bon de livraison</Label><Input id="r-bl" name="deliveryNoteNumber" /></div>
        <div><Label htmlFor="r-comment">Commentaire</Label><Input id="r-comment" name="comment" /></div>
      </div>
      <div className="overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="text-[11px] uppercase tracking-wider text-muted"><tr><th className="py-2 text-left">Produit</th><th className="text-right">Commandé</th><th className="px-2 text-left">Reçu</th><th className="text-left">Prix HT reçu</th><th className="text-left">Remarque</th></tr></thead>
          <tbody>
            {lines.map((l) => {
              const v = vals[l.id]!;
              const gap = okNum(v.q) && !new D(norm(v.q)).eq(l.quantity);
              const priceGap = okNum(v.p) && !new D(norm(v.p)).eq(l.unitPriceHt);
              return (
                <tr key={l.id} className="border-t border-border/60">
                  <td className="py-1.5">{l.name}</td>
                  <td className="num text-right">{fmtQ(l.quantity)} {l.unit}{l.packs && <p className="text-[11px] text-muted">{fmtQ(l.packs)} {l.packLabel}</p>}</td>
                  <td className="px-2"><div className="flex items-center gap-2"><Input aria-label={`Quantité reçue ${l.name}`} name={`rq:${l.id}`} value={v.q} onChange={(e) => setVals((x) => ({ ...x, [l.id]: { ...v, q: e.target.value } }))} inputMode="decimal" className={`h-8 w-24 text-right ${gap ? "border-warning" : ""}`} /><span className="text-xs text-muted">{l.unit}</span></div></td>
                  <td><Input aria-label={`Prix reçu ${l.name}`} name={`rp:${l.id}`} value={v.p} onChange={(e) => setVals((x) => ({ ...x, [l.id]: { ...v, p: e.target.value } }))} inputMode="decimal" className={`h-8 w-24 text-right ${priceGap ? "border-warning" : ""}`} /></td>
                  <td><Input aria-label={`Remarque ${l.name}`} name={`rn:${l.id}`} className="h-8 w-48 text-xs" placeholder={gap ? "Ex. manquant, abîmé" : ""} /></td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-4 border-t border-border pt-3">
        <p className="text-sm">Livré : <span className="num font-semibold">{formatEUR(total)}</span> HT <span className="text-muted">· commandé {formatEUR(ordered)}</span>{!total.equals(ordered) && <Badge tone="warning" className="ml-2">écart {formatEUR(total.sub(ordered))}</Badge>}</p>
        <Button type="submit" disabled={p}>{p ? "Enregistrement…" : "Valider la réception"}</Button>
      </div>
      <p className="text-[11px] text-muted">Mettez 0 pour un produit non livré. La réception entre dans le stock et fige la commande.</p>
      <Result s={s} />
    </form>
  );
}

export function CancelOrderForm({ id }: { id: string }) {
  const [s, a, p] = useActionState(cancelOrderAction, idle);
  const [open, setOpen] = useState(false);
  if (!open) return <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(true)}>Annuler la commande</Button>;
  return (
    <form action={a} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <Input name="reason" aria-label="Motif d'annulation" placeholder="Motif de l'annulation" className="h-9 w-56 text-sm" required minLength={3} />
      <Button type="submit" variant="secondary" size="sm" disabled={p}>Confirmer l&apos;annulation</Button>
      {s.message && <span className={`text-xs ${s.status === "error" ? "text-danger" : "text-success"}`}>{s.message}</span>}
    </form>
  );
}

export function PrintButton() {
  return <Button type="button" variant="secondary" size="sm" onClick={() => window.print()} className="print:hidden"><Printer className="h-4 w-4" /> Imprimer / PDF</Button>;
}
