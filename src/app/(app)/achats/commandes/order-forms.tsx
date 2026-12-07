"use client";
import { startTransition, useActionState, useMemo, useRef, useState } from "react";
import { Printer } from "lucide-react";
import { cancelOrderAction, createOrderAction, receiveOrderAction, reorderAction, saveOrderAction, scanDeliveryNoteAction, type OrderState } from "./actions";
import { Alert, Badge, Button, Input, Label, Select, buttonClass } from "@/components/ui/primitives";
import { Stepper } from "@/components/ui/stepper";
import { D, Money, deliveryFee, formatEUR, type DeliveryFeeRule } from "@/lib/finance";
import { frNum, isNum, normNum } from "@/lib/ui/quantity-input";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { MinimumBar } from "@/components/purchasing/minimum-bar";
import { minimumProgress } from "@/lib/purchasing/order-progress";

const idle: OrderState = { status: "idle", message: null };
const Result = ({ s }: { s: OrderState }) => <div aria-live="polite">{s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}</div>;
const norm = normNum;
const okNum = isNum;
const fmtQ = frNum;
/** Colonnes de la liste de commande sur ordinateur ; sur téléphone chaque produit devient une carte. */
const GRID = "lg:grid-cols-[minmax(0,2fr)_6rem_6rem_7rem_13rem_8rem_7rem]";

export function NewOrderForm({ establishments, suppliers, defaults }: { establishments: { id: string; name: string }[]; suppliers: { id: string; name: string; cutoff: string | null; lead: number | null }[]; defaults: { establishmentId: string; supplierId: string; expectedDate: string } }) {
  const [s, a, p] = useActionState(createOrderAction, idle);
  const aSubmit = useKeptSubmit(s, a);
  const [sup, setSup] = useState(defaults.supplierId);
  const cur = suppliers.find((x) => x.id === sup);
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-4">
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

/** Étiquette courte de la source du prix prérempli (K-122) ; le détail est dans l'infobulle. */
const PRICE_SOURCE_TAG: Record<string, string> = { offre: "offre", facture: "dernier", reception: "dernier", transfert: "dernier", catalogue: "cat." };

export type CatalogRow = {
  itemId: string; name: string; unit: string; family: string | null; supplierRef: string | null; packLabel: string | null; packSize: string | null;
  stock: string | null; incoming: string; status: string; price: string | null; priceSource: string | null;
  /** Explication de la source du prix prérempli (offre, dernier prix, catalogue), K-122. */
  priceHint: string | null; suggested: string | null;
};

export function OrderEditor({ orderId, catalog, others, initial, supplier, group }: {
  orderId: string; catalog: CatalogRow[]; others: CatalogRow[];
  /** Bon d'une commande groupée (v0.166) : frais répartis sur le groupe, envoi depuis la commande groupée. */
  group?: { href: string; number: string | null } | null;
  initial: { expectedDate: string; comment: string; lines: { itemId: string; amount: string; unitPriceHt: string }[] };
  supplier: { minOrderHt: string | null; cutoff: string | null; fee: DeliveryFeeRule; email?: string | null };
}) {
  const [s, a, p] = useActionState(saveOrderAction, idle);
  const aSubmit = useKeptSubmit(s, a);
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
  const progress = group ? null : minimumProgress(linesHt.toFixed(), supplier.minOrderHt);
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
    <form action={a} onSubmit={aSubmit} className="space-y-5">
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
        <div className="rounded-xl border border-border">
          <div className={`${GRID} hidden rounded-t-xl border-b border-border bg-surface-2/70 px-3 py-2.5 text-xs font-semibold text-muted lg:grid`} aria-hidden>
            <span>Produit</span><span className="text-right">En stock</span><span className="text-right">En livraison</span><span className="text-right">Conseillé</span><span>Quantité commandée</span><span>Prix HT / unité</span><span className="text-right">Montant HT</span>
          </div>
          <ul className="divide-y divide-border/60">
            {shown.map((r) => {
              const v = values[r.itemId] ?? { amount: "", price: "" };
              const ht = lineHt(r);
              const orderUnit = r.packSize ? `${r.packLabel ?? "colis"} × ${fmtQ(r.packSize)} ${r.unit}` : r.unit;
              const bad = v.amount !== "" && !okNum(v.amount);
              return (
                <li key={r.itemId} className={`${GRID} grid grid-cols-[1fr_auto] items-center gap-x-3 gap-y-2 px-3 py-2.5 ${ht ? "bg-success/8" : ""}`}>
                  <div className="order-1 min-w-0 lg:order-none">
                    <span className="font-medium">{r.name}</span>{r.supplierRef && <span className="ml-2 text-[11px] text-muted">{r.supplierRef}</span>}
                    {r.family && <p className="text-[11px] text-muted">{r.family}</p>}
                    <p className="text-[11px] text-muted lg:hidden">
                      Stock : {r.stock === null ? "inconnu" : <span className={r.status === "rupture" ? "text-danger" : r.status === "sous_minimum" ? "text-warning" : ""}>{fmtQ(r.stock)} {r.unit}</span>}
                      {!new D(r.incoming).isZero() && ` · en livraison ${fmtQ(r.incoming)} ${r.unit}`}
                      {r.suggested && <> · conseillé <button type="button" className="font-medium text-accent underline underline-offset-2" onClick={() => set(r.itemId, { amount: fmtQ(r.suggested!) })}>{fmtQ(r.suggested)} {r.packSize ? r.packLabel ?? "colis" : r.unit}</button></>}
                    </p>
                  </div>
                  <span className="num hidden text-right lg:block">{r.stock === null ? <span className="text-[11px] text-muted">inconnu</span> : <span className={r.status === "rupture" ? "text-danger" : r.status === "sous_minimum" ? "text-warning" : ""}>{fmtQ(r.stock)} {r.unit}</span>}</span>
                  <span className="num hidden text-right text-muted lg:block">{new D(r.incoming).isZero() ? "—" : `${fmtQ(r.incoming)} ${r.unit}`}</span>
                  <span className="num hidden text-right lg:block">{r.suggested ? `${fmtQ(r.suggested)} ${r.packSize ? r.packLabel ?? "colis" : r.unit}` : "—"}</span>
                  <div className="order-3 min-w-0 lg:order-none">
                    <Stepper label={`Quantité ${r.name}`} value={v.amount} onChange={(x) => set(r.itemId, { amount: x })} invalid={bad} />
                    <p className="mt-0.5 text-[11px] text-muted">{orderUnit}</p>
                  </div>
                  <div className="order-4 flex items-center justify-end gap-1 lg:order-none lg:justify-start">
                    <Input aria-label={`Prix ${r.name}`} value={v.price} onChange={(e) => set(r.itemId, { price: e.target.value })} inputMode="decimal" className="h-11 w-20! text-right lg:h-8 lg:w-24!" placeholder="0,00" />
                    {r.priceSource && <span className={`text-[11px] ${r.priceSource === "offre" ? "text-accent" : "text-muted"}`} title={r.priceHint ?? undefined}>{PRICE_SOURCE_TAG[r.priceSource] ?? r.priceSource}</span>}
                  </div>
                  <span className="num order-2 self-start text-right text-sm font-medium lg:order-none lg:self-auto lg:font-normal">{ht ? formatEUR(ht) : ""}</span>
                </li>
              );
            })}
          </ul>
          <p className="border-t border-border px-3 py-2 text-[11px] text-muted">Prix prérempli : offre de ce fournisseur si elle existe (« offre »), sinon dernier prix connu (« dernier »), sinon prix catalogue (« cat. »). Survolez l&apos;étiquette pour le détail.</p>
        </div>
      )}
      {others.length > 0 && (
        <div className="flex flex-wrap items-end gap-2">
          <div><Label htmlFor="e-add">Ajouter un autre produit</Label><Select id="e-add" value={toAdd} onChange={(e) => setToAdd(e.target.value)} className="h-9 w-64 text-[13px]"><option value="">Choisir…</option>{others.filter((o) => !rows.some((r) => r.itemId === o.itemId)).map((o) => <option key={o.itemId} value={o.itemId}>{o.name}</option>)}</Select></div>
          <Button type="button" variant="secondary" size="sm" onClick={addOther} disabled={!toAdd}>Ajouter</Button>
        </div>
      )}
      <div className="sticky bottom-[var(--tabbar-h)] z-10 -mx-5 border-t border-border bg-surface/95 px-5 py-3 backdrop-blur">
        {progress && supplier.minOrderHt && <MinimumBar progress={progress} min={supplier.minOrderHt} className="mb-3" />}
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <dl className="grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5 text-sm sm:grid-cols-[auto_auto_auto_auto] sm:gap-x-6" aria-live="polite">
            <dt className="text-muted">Produits ({filled.length})</dt><dd className="num text-right">{formatEUR(linesHt)}</dd>
            {group ? <><dt className="text-muted">Frais de livraison</dt><dd className="text-right text-xs text-muted">répartis sur la commande groupée</dd></> : <><dt className="text-muted">Frais de livraison</dt><dd className="num text-right">{formatEUR(fee)}</dd></>}
            <dt className="font-semibold">{group ? "Produits HT" : "Total HT"}</dt><dd className="num text-right font-semibold">{formatEUR(group ? linesHt : linesHt.add(fee))}</dd>
            {supplier.minOrderHt && <><dt className="text-muted">Minimum {formatEUR(Money.of(supplier.minOrderHt))}</dt><dd className="text-right">{below ? <Badge tone="danger">manque {formatEUR(Money.of(supplier.minOrderHt).sub(linesHt))}</Badge> : <Badge tone="success">atteint</Badge>}</dd></>}
            {supplier.cutoff && <><dt className="text-muted">Heure limite</dt><dd className="text-right">{supplier.cutoff}</dd></>}
          </dl>
          <div className="flex flex-wrap items-center gap-2">
            {!group && (supplier.email
              ? <label className="flex items-center gap-2 text-xs text-muted"><input type="checkbox" name="email" value="1" defaultChecked data-send-email /> Envoyer par e-mail à {supplier.email}</label>
              : <span className="text-xs text-muted">Pas d&apos;adresse e-mail sur la fiche fournisseur : bon à transmettre vous-même.</span>)}
            <Button type="submit" name="intent" value="save" variant="secondary" disabled={p || invalid}>Enregistrer</Button>
            {group ? <a href={group.href} className="inline-flex h-10 items-center rounded-[10px] border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2">Commande groupée{group.number ? ` ${group.number}` : ""} →</a>
              : <Button type="submit" name="intent" value="send" disabled={p || invalid || !filled.length}>Valider la commande</Button>}
          </div>
        </div>
      </div>
      {invalid && <p className="text-xs text-danger">Une quantité ou un prix est invalide (ex. 2,5).</p>}
      <Result s={s} />
    </form>
  );
}

export function ReceptionForm({ orderId, lines, today, prefill, deliveryNoteNumber, haccp = false }: { orderId: string; today: string; lines: { id: string; name: string; unit: string; quantity: string; unitPriceHt: string; packs: string | null; packLabel: string | null;
    /** Contrôle HACCP (v0.250) : catégorie devinée et température maximale (°C) ; null = produit sans température. */
    temp?: { category: string; label: string; max: string } | null }[];
  /** Relever les températures (droit d'enregistrer en HACCP) : elles partent au registre des contrôles à réception. */
  haccp?: boolean;
  /** Quantités et prix lus sur le bon de livraison photographié (null : valeurs de la commande). */
  prefill?: Record<string, { quantity: string; unitPriceHt: string | null }> | null; deliveryNoteNumber?: string | null }) {
  const [s, a, p] = useActionState(receiveOrderAction, idle);
  const aSubmit = useKeptSubmit(s, a);
  const [vals, setVals] = useState(() => Object.fromEntries(lines.map((l) => [l.id, { q: fmtQ(prefill?.[l.id]?.quantity ?? l.quantity), p: fmtQ(prefill?.[l.id]?.unitPriceHt ?? l.unitPriceHt) }])));
  const total = Money.sum(lines.map((l) => { const v = vals[l.id]!; return okNum(v.q) && okNum(v.p) ? Money.of(new D(norm(v.q)).times(norm(v.p))).round() : Money.zero(); }));
  const ordered = Money.sum(lines.map((l) => Money.of(new D(l.quantity).times(l.unitPriceHt)).round()));
  const missingLines = lines.filter((l) => { const v = vals[l.id]!; return okNum(v.q) && new D(norm(v.q)).lt(l.quantity); });
  const [backorder, setBackorder] = useState(false);
  const [temps, setTemps] = useState<Record<string, string>>({});
  const cold = haccp ? lines.filter((l) => l.temp) : [];
  /** Surgelés et glaces : la valeur saisie est négative (clavier du téléphone sans signe moins). */
  const signedTemp = (l: (typeof lines)[number], v: string) => { const t = v.replace(",", ".").trim(); return !t ? null : /^[+-]/.test(t) || !l.temp || Number(l.temp.max) >= 0 ? t : `-${t}`; };
  const tooWarm = (l: (typeof lines)[number]) => { const t = signedTemp(l, temps[l.id] ?? ""); return t !== null && l.temp && /^[+-]?\d+(\.\d+)?$/.test(t) && Number(t) > Number(l.temp.max); };
  const now = new Intl.DateTimeFormat("fr-FR", { timeZone: "Europe/Paris", hour: "2-digit", minute: "2-digit" }).format(new Date());
  const quarter = (() => { const [h, m] = now.split(":").map(Number); const mm = Math.floor((m ?? 0) / 15) * 15; return `${String(h).padStart(2, "0")}:${String(mm).padStart(2, "0")}`; })();
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-4">
      <input type="hidden" name="id" value={orderId} />
      <div className="grid gap-4 sm:grid-cols-4">
        <div><Label htmlFor="r-date" required>Date de réception</Label><Input id="r-date" type="date" name="receivedDate" defaultValue={today} max={today} required /></div>
        <div><Label htmlFor="r-time">Heure</Label><Input id="r-time" type="time" name="receivedTime" step={900} defaultValue={quarter} /></div>
        <div><Label htmlFor="r-bl">N° de bon de livraison</Label><Input id="r-bl" name="deliveryNoteNumber" defaultValue={deliveryNoteNumber ?? undefined} maxLength={60} /></div>
        <div><Label htmlFor="r-comment">Commentaire</Label><Input id="r-comment" name="comment" /></div>
      </div>
      {prefill && <Alert tone="info" title="Quantités et prix préremplis depuis le bon de livraison lu.">Vérifiez d&apos;un coup d&apos;œil puis validez : un produit absent du bon est à 0.</Alert>}
      <ul className="divide-y divide-border/60 rounded-xl border border-border">
        {lines.map((l) => {
          const v = vals[l.id]!;
          const gap = okNum(v.q) && !new D(norm(v.q)).eq(l.quantity);
          const priceGap = okNum(v.p) && !new D(norm(v.p)).eq(l.unitPriceHt);
          const setV = (patch: Partial<{ q: string; p: string }>) => setVals((x) => ({ ...x, [l.id]: { ...x[l.id]!, ...patch } }));
          return (
            <li key={l.id} className={`flex flex-col gap-2 px-3 py-2.5 lg:flex-row lg:items-center lg:gap-4 ${gap || priceGap ? "bg-warning/8" : ""}`}>
              <div className="min-w-0 flex-1">
                <p className="font-medium">{l.name}</p>
                <p className="num text-[11px] text-muted">Commandé : {fmtQ(l.quantity)} {l.unit}{l.packs && ` (${fmtQ(l.packs)} ${l.packLabel})`} à {fmtQ(l.unitPriceHt)} €</p>
              </div>
              <div className="flex flex-wrap items-end gap-3">
                <div><p className="mb-1 text-[11px] font-medium text-muted">Reçu</p>
                  <Stepper label={`Quantité reçue ${l.name}`} name={`rq:${l.id}`} value={v.q} onChange={(x) => setV({ q: x })} unit={l.unit} invalid={(v.q !== "" && !okNum(v.q)) || undefined} className={gap ? "[&_input]:border-warning" : ""} /></div>
                <div><p className="mb-1 text-[11px] font-medium text-muted">Prix HT reçu</p>
                  <Input aria-label={`Prix reçu ${l.name}`} name={`rp:${l.id}`} value={v.p} onChange={(e) => setV({ p: e.target.value })} inputMode="decimal" className={`h-11 w-24! text-right lg:h-9 ${priceGap ? "border-warning" : ""}`} /></div>
                <div className="w-full sm:w-auto"><p className="mb-1 text-[11px] font-medium text-muted">Remarque</p>
                  <Input aria-label={`Remarque ${l.name}`} name={`rn:${l.id}`} className="h-11 w-full text-xs sm:w-48! lg:h-9" placeholder={gap ? "Ex. manquant, abîmé" : ""} /></div>
                <div><p className="mb-1 text-[11px] font-medium text-muted">Date limite</p>
                  <div className="flex gap-1">
                    <select aria-label={`Type de date limite ${l.name}`} name={`rk:${l.id}`} defaultValue="dlc" className="h-11 rounded-[10px] border border-border px-1 text-xs text-fg lg:h-9" title="DLC : date limite de consommation · DDM : date de durabilité minimale (ex-DLUO)">
                      <option value="dlc">DLC</option><option value="ddm">DDM</option>
                    </select>
                    <Input aria-label={`Date limite ${l.name}`} type="date" name={`rd:${l.id}`} min={today} className="h-11 w-36! text-xs lg:h-9" />
                  </div></div>
                <div><p className="mb-1 text-[11px] font-medium text-muted">N° de lot</p>
                  <Input aria-label={`Numéro de lot ${l.name}`} name={`rl:${l.id}`} maxLength={60} className="h-11 w-28! text-xs lg:h-9" /></div>
                {haccp && l.temp && (
                  <div data-reception-temp={l.name}><p className="mb-1 text-[11px] font-medium text-muted" title={l.temp.label}>T° ≤ {l.temp.max.replace(".", ",")} °C</p>
                    <input type="hidden" name={`rc:${l.id}`} value={l.temp.category} />
                    <input type="hidden" name={`rt:${l.id}`} value={signedTemp(l, temps[l.id] ?? "") ?? ""} />
                    <div className="flex items-center gap-1">
                      {Number(l.temp.max) < 0 && <span className="text-sm font-semibold text-muted" aria-hidden>−</span>}
                      <Input aria-label={`Température ${l.name}`} inputMode="decimal" value={temps[l.id] ?? ""} onChange={(e) => setTemps((x) => ({ ...x, [l.id]: e.target.value }))}
                        className={`h-11 w-20! text-right text-xs lg:h-9 ${tooWarm(l) ? "border-danger" : ""}`} placeholder="°C" />
                    </div>
                    {tooWarm(l) && <p className="mt-0.5 text-[11px] font-medium text-danger">Trop chaud</p>}
                  </div>
                )}
              </div>
            </li>
          );
        })}
      </ul>
      {cold.length > 0 && (
        <div className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-surface-2/60 px-4 py-3 text-sm" data-reception-haccp>
          <p className="min-w-60 flex-1 text-muted"><span className="font-medium text-fg">Températures HACCP</span> : relevez celles des {cold.length} produit{cold.length > 1 ? "s" : ""} frais ou surgelé{cold.length > 1 ? "s" : ""}. Elles vont directement au registre des contrôles à réception.</p>
        </div>
      )}
      {missingLines.length > 0 && (
        <div className="rounded-xl border border-warning/40 bg-warning/8 px-4 py-3" data-backorder-choice>
          <label className="flex items-start gap-3 text-sm font-medium text-fg">
            <input type="checkbox" name="backorder" value="1" checked={backorder} onChange={(e) => setBackorder(e.target.checked)} className="mt-0.5 h-5 w-5 accent-[var(--color-accent)]" />
            <span>Le manquant arrivera plus tard ({missingLines.length} produit{missingLines.length > 1 ? "s" : ""})<span className="block text-xs font-normal text-muted">ALTAIR crée un reliquat : un bon « envoyée » pour le reste, déjà compté « en livraison ». Sinon, le manquant est considéré comme perdu (demande d&apos;avoir possible).</span></span>
          </label>
          {backorder && <div className="mt-2 pl-8"><Label htmlFor="r-bo-date">Livraison du reliquat prévue le</Label><Input id="r-bo-date" type="date" name="backorderDate" min={today} className="h-11 w-44! lg:h-9" /></div>}
        </div>
      )}
      <div className="sticky bottom-[var(--tabbar-h)] z-10 -mx-5 flex flex-wrap items-center justify-between gap-3 border-t border-border bg-surface/95 px-5 py-3 backdrop-blur">
        <p className="text-sm">Livré : <span className="num font-semibold">{formatEUR(total)}</span> HT <span className="text-muted">· commandé {formatEUR(ordered)}</span>{!total.equals(ordered) && <Badge tone="warning" className="ml-2">écart {formatEUR(total.sub(ordered))}</Badge>}</p>
        <Button type="submit" disabled={p}>{p ? "Enregistrement…" : "Valider la réception"}</Button>
      </div>
      <p className="text-[11px] text-muted">Mettez 0 pour un produit non livré (ou la quantité réellement reçue pour une livraison partielle). La réception entre dans le stock et fige la commande. Date limite et n° de lot sont facultatifs : renseignés, ils alimentent l&apos;alerte de péremption (Stocks › Dates limites).</p>
      <Result s={s} />
    </form>
  );
}

export function CancelOrderForm({ id }: { id: string }) {
  const [s, a, p] = useActionState(cancelOrderAction, idle);
  const aSubmit = useKeptSubmit(s, a);
  const [open, setOpen] = useState(false);
  if (!open) return <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(true)}>Annuler la commande</Button>;
  return (
    <form action={a} onSubmit={aSubmit} className="flex flex-wrap items-center gap-2">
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

/** Commander à nouveau : mêmes produits et quantités, derniers prix connus, nouveau brouillon à vérifier avant validation. */
export function ReorderForm({ id, defaultDate, today }: { id: string; defaultDate: string; today: string }) {
  const [s, action, pending] = useActionState(reorderAction, idle);
  const actionSubmit = useKeptSubmit(s, action);
  return (
    <form action={action} onSubmit={actionSubmit} className="space-y-2" data-reorder-form>
      <input type="hidden" name="id" value={id} />
      <div><Label htmlFor="ro-date" required>Livraison souhaitée</Label><Input id="ro-date" name="expectedDate" type="date" required min={today} defaultValue={defaultDate} /></div>
      <Button type="submit" variant="secondary" size="sm" disabled={pending}>{pending ? "Préparation…" : "Commander à nouveau"}</Button>
      <Result s={s} />
    </form>
  );
}

/** Réduit une photo dans le navigateur (2 000 px, JPEG) : envoi rapide, sous la limite de 5 Mo, lecture moins coûteuse. */
async function shrink(file: File): Promise<Blob> {
  if (!file.type.startsWith("image/")) return file;
  try {
    const bmp = await createImageBitmap(file);
    const scale = Math.min(1, 2000 / Math.max(bmp.width, bmp.height));
    const c = document.createElement("canvas");
    c.width = Math.round(bmp.width * scale); c.height = Math.round(bmp.height * scale);
    c.getContext("2d")!.drawImage(bmp, 0, 0, c.width, c.height);
    return await new Promise<Blob>((ok) => c.toBlob((b) => ok(b ?? file), "image/jpeg", 0.85));
  } catch { return file; }
}

export function DeliveryNoteForm({ orderId, hasScan }: { orderId: string; hasScan: boolean }) {
  const [s, a, p] = useActionState(scanDeliveryNoteAction, idle);
  const [busy, setBusy] = useState(false);
  const input = useRef<HTMLInputElement>(null);
  const onFile = async (f: File | undefined) => {
    if (!f) return;
    setBusy(true);
    const blob = await shrink(f);
    const fd = new FormData();
    fd.set("id", orderId);
    fd.set("file", new File([blob], blob === f ? f.name : "bon-de-livraison.jpg", { type: blob.type || f.type }));
    startTransition(() => a(fd));
    setBusy(false);
    if (input.current) input.current.value = "";
  };
  return (
    <div className="space-y-2" data-delivery-note-form>
      <label className="inline-flex cursor-pointer">
        <span className={`${buttonClass(p || busy ? "secondary" : "primary", "sm")} ${p || busy ? "opacity-70" : ""}`}>
          {p || busy ? "Lecture en cours…" : hasScan ? "Reprendre une photo du bon" : "Photographier le bon de livraison"}
        </span>
        <input ref={input} type="file" name="file" accept="image/jpeg,image/png,image/webp,application/pdf" capture="environment" className="sr-only" disabled={p || busy}
          aria-label="Photo ou PDF du bon de livraison" onChange={(e) => void onFile(e.target.files?.[0])} />
      </label>
      <p className="text-[11px] text-muted">Photo à plat, en entier et nette, ou PDF. ALTAIR lit chaque ligne et la compare à la commande : manquants, quantités et prix au centime.</p>
      <Result s={s} />
    </div>
  );
}
