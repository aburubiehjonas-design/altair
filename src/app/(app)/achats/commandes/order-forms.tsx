"use client";
import { HolidayDelivery } from "./holiday-delivery";
import { stillToMeasure } from "@/lib/purchasing/reception-temperatures";
import { pluriel } from "@/lib/format/pluriel";
import { unitCount } from "@/lib/format/quantite";
import { trouveMots } from "@/lib/format/sans-accent";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { DialogKeyboard } from "@/components/ui/dialog-keyboard";
import { inPacks, stockQuantity, stockUnitPrice, type PackedLine } from "@/lib/purchasing/reception-packs";
import { francoAmount, francoStatus, type Franco } from "@/lib/purchasing/franco";
import { startTransition, useActionState, useMemo, useState, type FormEvent } from "react";
import { confirmSubmit } from "@/components/ui/confirm-dialog";
import { receptionDoubt } from "@/lib/purchasing/typing-doubts";
import { useChanged } from "@/lib/react/use-changed";
import { useDraft } from "@/lib/react/use-draft";
import { parseOrderDraft, type OrderDraft } from "@/lib/purchasing/form-drafts";
import { AlertTriangle, Check, Printer } from "lucide-react";
import { OfflineNotice, useOfflineQueue } from "@/components/purchasing/offline-queue";
import {
  cancelOrderAction,
  createOrderAction,
  receiveOrderAction,
  reorderAction,
  saveOrderAction,
  scanDeliveryNoteAction,
  type OrderState,
} from "./actions";
import { Alert, Badge, Button, CODE_INPUT, Input, Label, Select } from "@/components/ui/primitives";
import { Stepper } from "@/components/ui/stepper";
import { D, Money, deliveryFee, formatEUR, formatUnitPrice, type DeliveryFeeRule } from "@/lib/finance";
import { frNum, frPrice, isNum, normNum } from "@/lib/ui/quantity-input";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { OpenedSince } from "@/components/ui/opened-since";
import { useEnvoiGarde } from "@/lib/react/use-envoi-garde";
import { useStored, writeStored } from "@/lib/react/use-stored";
import { PhotoButtons } from "@/components/purchasing/photo-buttons";
import { shrinkPhoto } from "@/lib/web/shrink-photo";
import { isRedirect } from "@/lib/purchasing/offline-send";
import {
  parseReceptionDraft,
  type ReceptionDraft,
  type ReceptionExtra as Extra,
} from "@/lib/purchasing/reception-draft";
import { ReceptionMoment } from "./reception-moment";
import { NumberFault, numberFault } from "@/components/purchasing/number-fault";
import { MinimumBar } from "@/components/purchasing/minimum-bar";

const idle: OrderState = { status: "idle", message: null };
/** `className` : marge quand le message est posé dans la barre collée en bas (invisible sinon, sous toute la liste). */
const Result = ({ s, className }: { s: OrderState; className?: string }) => (
  <div aria-live="polite">
    {s.message && (
      <div className={className}>
        <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />
      </div>
    )}
  </div>
);
const norm = normNum;
const okNum = isNum;
const fmtQ = frNum;
/** Colonnes de la liste de commande sur ordinateur ; sur téléphone chaque produit devient une carte. */
const GRID = "xl:grid-cols-[minmax(0,2fr)_6rem_6rem_7rem_13rem_8rem_7rem]";

export function NewOrderForm({
  establishments,
  suppliers,
  defaults,
}: {
  establishments: { id: string; name: string }[];
  /** `delivery` : première livraison possible selon ses jours, son délai et son heure limite. */
  suppliers: { id: string; name: string; cutoff: string | null; lead: number | null; delivery: string }[];
  defaults: { establishmentId: string; supplierId: string; expectedDate: string; today: string };
}) {
  const [s, a, p] = useActionState(sansCoupure(createOrderAction, { uneFois: true }), idle);
  const aSubmit = useKeptSubmit(s, a);
  const [sup, setSup] = useState(defaults.supplierId);
  const cur = suppliers.find((x) => x.id === sup);
  // Date proposée d'après les jours de livraison et le délai du fournisseur choisi, tant que la personne n'a pas tapé la sienne.
  const [typedDate, setTypedDate] = useState<string | null>(null);
  const date = typedDate ?? cur?.delivery ?? defaults.expectedDate;
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-4">
      <div className="grid gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="o-sup" required>
            Fournisseur
          </Label>
          <Select id="o-sup" name="supplierId" required value={sup} onChange={(e) => setSup(e.target.value)}>
            <option value="">Choisir un fournisseur…</option>
            {suppliers.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
          {cur && (cur.cutoff || cur.lead !== null) && (
            <p className="mt-1 text-xs text-muted">
              {cur.cutoff ? `Commande avant ${cur.cutoff}` : ""}
              {cur.cutoff && cur.lead !== null ? " · " : ""}
              {cur.lead !== null ? `livraison en ${cur.lead} j` : ""}
            </p>
          )}
        </div>
        <div>
          <Label htmlFor="o-est" required>
            Établissement
          </Label>
          <Select id="o-est" name="establishmentId" defaultValue={defaults.establishmentId}>
            {establishments.map((e) => (
              <option key={e.id} value={e.id}>
                {e.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="o-date" required>
            Livraison souhaitée le
          </Label>
          <Input
            id="o-date"
            type="date"
            name="expectedDate"
            value={date}
            onChange={(e) => setTypedDate(e.target.value)}
            min={defaults.today}
            required
          />
          <HolidayDelivery date={date} />
        </div>
        <div>
          <Label htmlFor="o-comment">Commentaire pour le fournisseur</Label>
          <Input id="o-comment" name="comment" placeholder="Ex. livrer avant 10 h" />
        </div>
      </div>
      <Button type="submit" disabled={p || !suppliers.length}>
        {p ? "Création…" : "Continuer"}
      </Button>
      <Result s={s} />
    </form>
  );
}

/** Étiquette courte de la source du prix prérempli (K-122) ; le détail est dans l'infobulle. */
const PRICE_SOURCE_TAG: Record<string, string> = {
  offre: "offre",
  facture: "dernier",
  reception: "dernier",
  transfert: "dernier",
  catalogue: "cat.",
};

export type CatalogRow = {
  itemId: string;
  name: string;
  unit: string;
  netQuantity?: string | null;
  netUnit?: string | null;
  family: string | null;
  supplierRef: string | null;
  packLabel: string | null;
  packSize: string | null;
  stock: string | null;
  incoming: string;
  status: string;
  price: string | null;
  priceSource: string | null;
  /** Explication de la source du prix prérempli (offre, dernier prix, catalogue), K-122. */
  priceHint: string | null;
  suggested: string | null;
};

/**
 * Produit hors catalogue du fournisseur, en ligne courte (audit Achats 21/12, 4 tours) : [id, nom, unité, contenance,
 * unité de contenance, libellé du colis, taille du colis, prix, source du prix, date de l'offre (JJ/MM/AAAA, "" sans date)].
 */
export type OtherItem = [
  itemId: string,
  name: string,
  unit: string,
  netQuantity: string | null,
  netUnit: string | null,
  packLabel: string | null,
  packSize: string | null,
  price: string | null,
  priceSource: string | null,
  offerDate: string | null,
];

/** Ligne complète d'un produit hors catalogue (même texte d'aide qu'avant, K-122). */
export function otherRow(o: OtherItem, supplierName: string): CatalogRow {
  const [itemId, name, unit, netQuantity, netUnit, packLabel, packSize, price, priceSource, offerDate] = o;
  return {
    itemId,
    name,
    unit,
    netQuantity,
    netUnit,
    family: null,
    supplierRef: null,
    packLabel,
    packSize,
    stock: null,
    incoming: "0",
    status: "inconnu",
    price,
    priceSource,
    priceHint:
      priceSource === "offre"
        ? `Prix de l'offre ${supplierName}${offerDate ? ` du ${offerDate}` : ""}, par ${unit}`
        : priceSource
          ? "Prix catalogue de la fiche produit"
          : null,
    suggested: null,
  };
}

/** Produits dessinés d'un coup dans un brouillon de commande. */
const ORDER_STEP = 40;

export function OrderEditor({
  orderId,
  catalog,
  others,
  initial,
  supplier,
  group,
  today,
  draftKey = null,
}: {
  /** Saisie gardée sur l'appareil sous cette clé jusqu'à l'enregistrement du bon. */
  draftKey?: string | null;
  /** Jour de Paris : pas de date de livraison passée (AC-05). */
  today?: string;
  orderId: string;
  catalog: CatalogRow[];
  others: OtherItem[];
  /** Bon d'une commande groupée (v0.166) : frais répartis sur le groupe, envoi depuis la commande groupée (sans accès : `href` null). */
  group?: { href: string | null; number: string | null } | null;
  initial: { expectedDate: string; comment: string; lines: { itemId: string; amount: string; unitPriceHt: string }[] };
  supplier: {
    name: string;
    franco: Franco | null;
    cutoff: string | null;
    fee: DeliveryFeeRule;
    email?: string | null;
  };
}) {
  const send = useMemo(
    () => async (prev: OrderState, f: FormData) => {
      try {
        return await saveOrderAction(prev, f);
      } catch (e) {
        if (draftKey && isRedirect(e)) writeStored(draftKey, null);
        throw e;
      }
    },
    [draftKey],
  );
  const [s, a, p] = useActionState(sansCoupure(send), idle);
  const aSubmit = useKeptSubmit(s, a);
  const [head, setHead] = useState({ expectedDate: initial.expectedDate, comment: initial.comment });
  const startRows = useMemo(() => {
    const extra = others
      .filter((o) => initial.lines.some((l) => l.itemId === o[0]))
      .map((o) => otherRow(o, supplier.name));
    // Produits déjà commandés en tête (appli Commande) : avec 200 produits au catalogue, ils se perdaient dans la liste.
    const ordered = new Set(initial.lines.map((l) => l.itemId));
    const all = [...catalog, ...extra];
    return [...all.filter((r) => ordered.has(r.itemId)), ...all.filter((r) => !ordered.has(r.itemId))];
  }, [catalog, others, initial.lines, supplier.name]);
  const [rows, setRows] = useState<CatalogRow[]>(startRows);
  const [values, setValues] = useState<Record<string, { amount: string; price: string }>>(() =>
    Object.fromEntries([
      ...startRows.map((r) => [r.itemId, { amount: "", price: r.price ? frPrice(r.price) : "" }]),
      ...initial.lines.map((l) => [l.itemId, { amount: fmtQ(l.amount), price: frPrice(l.unitPriceHt) }]),
    ]),
  );
  const [q, setQ] = useState("");
  const [limit, setLimit] = useState(ORDER_STEP);
  const [onlyFilled, setOnlyFilled] = useState(false);
  const [toAdd, setToAdd] = useState("");
  const [showOthers, setShowOthers] = useState(false);
  const set = (id: string, patch: Partial<{ amount: string; price: string }>) =>
    setValues((v) => ({ ...v, [id]: { ...(v[id] ?? { amount: "", price: "" }), ...patch } }));

  const lineHt = (r: CatalogRow) => {
    const v = values[r.itemId];
    if (!v || !okNum(v.amount) || !okNum(v.price) || new D(norm(v.amount)).isZero()) return null;
    const qty = new D(norm(v.amount)).times(r.packSize ?? "1");
    return Money.of(qty.times(norm(v.price))).round();
  };
  const filled = rows.filter((r) => lineHt(r));
  const linesHt = Money.sum(filled.map((r) => lineHt(r)!));
  let fee = Money.zero();
  try {
    fee = filled.length ? deliveryFee(supplier.fee, linesHt) : Money.zero();
  } catch {
    /* paliers invalides : affichés sur la fiche fournisseur */
  }
  // Franco en euros, en bouteilles ou en litres (v0.429) : compté dans l'unité du fournisseur.
  const franco = supplier.franco;
  const fst = franco
    ? francoStatus(
        franco,
        filled.map((r) => ({
          item: r,
          stockQty: new D(norm(values[r.itemId]!.amount)).times(r.packSize ?? "1"),
          ht: lineHt(r)!.toFixed(),
        })),
      )
    : null;
  const below = fst ? !fst.ok : false;
  const progress = group || !fst ? null : fst.progress;
  const faulty = rows.filter((r) => {
    const v = values[r.itemId];
    return v && v.amount !== "" && (!okNum(v.amount) || !okNum(v.price));
  });
  const invalid = faulty.length > 0;
  const payload = JSON.stringify({
    ...head,
    lines: rows
      .filter(
        (r) =>
          values[r.itemId]?.amount &&
          okNum(values[r.itemId]!.amount) &&
          !new D(norm(values[r.itemId]!.amount)).isZero(),
      )
      .map((r) => ({
        itemId: r.itemId,
        amount: norm(values[r.itemId]!.amount),
        unitPriceHt: norm(values[r.itemId]!.price || "0"),
        shown: { unit: r.unit, packSize: r.packSize },
      })),
  });
  const shown = rows.filter(
    (r) =>
      (!q || trouveMots(`${r.name} ${r.supplierRef ?? ""}`, q)) && (!onlyFilled || lineHt(r) || faulty.includes(r)),
  );
  // Liste ouverte par pas (appli Commande) : 40 produits, les autres à la demande ; une ligne remplie reste toujours visible.
  const drawn = shown.filter((r, i) => i < limit || !!values[r.itemId]?.amount);
  const loadSuggestions = () =>
    setValues((v) => {
      const n = { ...v };
      for (const r of rows)
        if (r.suggested && !n[r.itemId]?.amount)
          n[r.itemId] = { amount: fmtQ(r.suggested), price: n[r.itemId]?.price || (r.price ? frPrice(r.price) : "") };
      return n;
    });
  const addOther = () => {
    const found = others.find((x) => x[0] === toAdd);
    if (!found || rows.some((r) => r.itemId === found[0])) return;
    const o = otherRow(found, supplier.name);
    setRows((rs) => [o, ...rs]);
    set(o.itemId, { amount: "", price: o.price ? frPrice(o.price) : "" });
    setToAdd("");
  };
  const suggestions = rows.filter((r) => r.suggested).length;

  // Bon quitté sans enregistrer (appel, appli fermée) : seules les lignes changées sont gardées sur l'appareil.
  const base = JSON.stringify(initial);
  /** Dernière saisie enregistrée : au départ celle du bon, puis celle du dernier « Enregistrer » réussi. */
  const [saved, setSaved] = useState({ head, values });
  const [sent, setSent] = useState(saved);
  if (useChanged(s) && s.status === "success") setSaved(sent);
  const changed = Object.entries(values).filter(([id, v]) => {
    const was = saved.values[id];
    return v.amount !== (was?.amount ?? "") || (was ? v.price !== was.price : false);
  });
  /** Unité et colis montrés pour un produit, sur le bon ou encore à ajouter. */
  const unitOf = (id: string) => {
    const other = others.find((o) => o[0] === id);
    const r = rows.find((x) => x.itemId === id) ?? (other && otherRow(other, supplier.name));
    return r ? `${r.unit}|${r.packSize ?? 1}` : null;
  };
  const draft = useDraft(
    draftKey,
    JSON.stringify({
      base,
      head,
      values: Object.fromEntries(changed),
      units: Object.fromEntries(changed.map(([id]) => [id, unitOf(id) ?? ""])),
    } satisfies OrderDraft),
    changed.length > 0 || head.expectedDate !== saved.head.expectedDate || head.comment !== saved.head.comment,
  );
  const found = parseOrderDraft(draft.found, base, unitOf);
  const resume = () => {
    if (!found) return;
    const missing = Object.keys(found.values).filter((id) => !rows.some((r) => r.itemId === id));
    setRows((rs) => [...others.filter((o) => missing.includes(o[0])).map((o) => otherRow(o, supplier.name)), ...rs]);
    setHead(found.head);
    setValues((v) => ({ ...v, ...found.values }));
  };

  return (
    <form
      data-brouillon={draftKey ? "" : undefined}
      action={a}
      onSubmit={(e) => {
        setSent({ head, values });
        aSubmit(e);
      }}
      className="space-y-5"
    >
      {found && (
        <Alert tone="warning" title="Des changements non enregistrés ont été retrouvés sur cet appareil">
          <div className="mt-2 flex flex-wrap gap-2" data-order-draft>
            <Button type="button" size="sm" onClick={resume}>
              Reprendre
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={draft.drop}>
              Effacer
            </Button>
          </div>
        </Alert>
      )}
      <input type="hidden" name="id" value={orderId} />
      <input type="hidden" name="payload" value={payload} />
      <OpenedSince />
      <div className="grid gap-4 sm:grid-cols-[12rem_1fr]">
        <div>
          <Label htmlFor="e-date" required>
            Livraison souhaitée
          </Label>
          <Input
            id="e-date"
            type="date"
            min={today}
            value={head.expectedDate}
            onChange={(e) => setHead({ ...head, expectedDate: e.target.value })}
          />
          <HolidayDelivery date={head.expectedDate} />
        </div>
        <div>
          <Label htmlFor="e-comment">Commentaire pour le fournisseur</Label>
          <Input id="e-comment" value={head.comment} onChange={(e) => setHead({ ...head, comment: e.target.value })} />
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        {suggestions > 0 && (
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={loadSuggestions}
            title="Stock cible − stock − en cours de livraison, arrondi au colis"
          >
            Charger les recommandations ({suggestions})
          </Button>
        )}
        <Button type="button" variant="secondary" size="sm" onClick={() => setOnlyFilled((x) => !x)}>
          {onlyFilled ? "Afficher tous les produits" : "Masquer les produits sans quantité"}
        </Button>
        <Input
          aria-label="Rechercher un produit"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Rechercher un produit"
          className="h-9 w-56 text-meta max-sm:order-first max-sm:w-full"
        />
      </div>
      {!rows.length && (
        <Alert tone="info" title="Aucun produit rattaché à ce fournisseur">
          Choisissez-le comme fournisseur habituel sur vos fiches produit, ou ajoutez un produit ci-dessous.
        </Alert>
      )}
      {rows.length > 0 && (
        <div className="rounded-xl border border-border">
          <div
            className={`${GRID} hidden gap-x-3 rounded-t-xl border-b border-border bg-surface-2/70 px-3 py-2.5 text-xs font-semibold text-muted xl:grid`}
            aria-hidden
          >
            <span>Produit</span>
            <span className="text-right">En stock</span>
            <span className="text-right">En livraison</span>
            <span className="text-right">Conseillé</span>
            <span>Quantité commandée</span>
            <span>Prix HT / unité</span>
            <span className="text-right">Montant HT</span>
          </div>
          {!shown.length && (
            <p className="px-3 py-4 text-sm text-muted" role="status">
              {q ? `Aucun produit ne correspond à « ${q} ».` : "Aucune quantité saisie pour l'instant."}
            </p>
          )}
          <ul className="divide-y divide-border/60">
            {drawn.map((r) => {
              const v = values[r.itemId] ?? { amount: "", price: "" };
              const ht = lineHt(r);
              const orderUnit = r.packSize ? `${r.packLabel ?? "colis"} × ${unitCount(r.packSize, r.unit)}` : r.unit;
              // « kg », « L » : au téléphone et sur iPad, l'unité se lit à côté du prix (« €/kg ») au lieu de prendre une ligne.
              const shortUnit = orderUnit.length <= 2;
              const bad = v.amount !== "" && !okNum(v.amount);
              return (
                <li
                  key={r.itemId}
                  data-ligne={r.itemId}
                  className={`${GRID} flex flex-wrap items-center gap-x-3 gap-y-2 px-3 py-2.5 xl:grid ${ht ? "bg-success/8" : ""}`}
                >
                  <div className="order-1 min-w-0 flex-1 basis-40 xl:order-none">
                    <span className="font-medium">{r.name}</span>
                    {r.supplierRef && <span className="ml-2 text-xs text-muted">{r.supplierRef}</span>}
                    {r.family && <p className="hidden text-xs text-muted xl:block">{r.family}</p>}
                    <p className="text-xs text-muted xl:hidden">
                      {r.family && `${r.family} · `}Stock :{" "}
                      {r.stock === null ? (
                        "inconnu"
                      ) : (
                        <span
                          className={
                            r.status === "rupture" ? "text-danger" : r.status === "sous_minimum" ? "text-warning" : ""
                          }
                        >
                          {unitCount(r.stock, r.unit)}
                        </span>
                      )}
                      {!new D(r.incoming).isZero() && ` · en livraison ${unitCount(r.incoming, r.unit)}`}
                      {r.suggested && (
                        <>
                          {" · "}
                          <span className="-my-3 inline-flex items-center gap-1 whitespace-nowrap">
                            conseillé
                            <button
                              type="button"
                              className="font-medium text-accent underline underline-offset-2"
                              onClick={() => set(r.itemId, { amount: fmtQ(r.suggested!) })}
                            >
                              {fmtQ(r.suggested)} {r.packSize ? (r.packLabel ?? "colis") : r.unit}
                            </button>
                          </span>
                        </>
                      )}
                    </p>
                  </div>
                  <span className="num hidden text-right xl:block">
                    {r.stock === null ? (
                      <span className="text-xs text-muted">inconnu</span>
                    ) : (
                      <span
                        className={
                          r.status === "rupture" ? "text-danger" : r.status === "sous_minimum" ? "text-warning" : ""
                        }
                      >
                        {unitCount(r.stock, r.unit)}
                      </span>
                    )}
                  </span>
                  <span className="num hidden text-right text-muted xl:block">
                    {new D(r.incoming).isZero() ? "—" : unitCount(r.incoming, r.unit)}
                  </span>
                  <span className="num hidden text-right xl:block">
                    {r.suggested ? `${fmtQ(r.suggested)} ${r.packSize ? (r.packLabel ?? "colis") : r.unit}` : "—"}
                  </span>
                  <div className="order-3 min-w-0 xl:order-none">
                    <Stepper
                      label={`Quantité ${r.name}`}
                      value={v.amount}
                      onChange={(x) => set(r.itemId, { amount: x })}
                      invalid={bad}
                    />
                    <p className={`mt-0.5 text-xs text-muted ${shortUnit ? "max-xl:hidden" : ""}`}>{orderUnit}</p>
                  </div>
                  <div className="order-4 flex grow items-center justify-end gap-1 xl:order-none xl:justify-start">
                    <Input
                      aria-label={`Prix ${r.name}`}
                      value={v.price}
                      onChange={(e) => set(r.itemId, { price: e.target.value })}
                      inputMode="decimal"
                      aria-invalid={(v.amount !== "" && !okNum(v.price)) || undefined}
                      className="h-11 w-20! text-right aria-[invalid=true]:border-danger xl:h-8 xl:w-24!"
                      placeholder="0,00"
                    />
                    <span className="text-xs text-muted">
                      {shortUnit && <span className="block xl:hidden">€/{r.unit}</span>}
                      {r.priceSource && (
                        <span
                          className={`text-xs ${r.priceSource === "offre" ? "text-accent" : "text-muted"}`}
                          title={r.priceHint ?? undefined}
                        >
                          {PRICE_SOURCE_TAG[r.priceSource] ?? r.priceSource}
                        </span>
                      )}
                    </span>
                  </div>
                  <span className="num order-2 self-start text-right text-sm font-medium empty:hidden xl:order-none xl:self-auto xl:font-normal">
                    {ht ? formatEUR(ht) : ""}
                  </span>
                </li>
              );
            })}
          </ul>
          {shown.length > drawn.length && (
            <div className="border-t border-border p-3">
              <Button
                type="button"
                variant="secondary"
                className="w-full"
                onClick={() => setLimit((n) => n + ORDER_STEP)}
                data-order-more
              >
                Afficher plus de produits ({shown.length - drawn.length})
              </Button>
            </div>
          )}
          <p className="border-t border-border px-3 py-2 text-xs text-muted">
            Prix prérempli : offre de ce fournisseur si elle existe (« offre »), sinon dernier prix connu (« dernier »),
            sinon prix catalogue (« cat. »).
          </p>
        </div>
      )}
      {others.length > 0 && (
        <div className="flex flex-wrap items-end gap-2">
          <div>
            <Label htmlFor="e-add">Ajouter un autre produit</Label>
            {/* Options dessinées au premier contact (900 produits : ~65 Ko de HTML en moins à l'ouverture). */}
            <Select
              id="e-add"
              value={toAdd}
              onChange={(e) => setToAdd(e.target.value)}
              onFocus={() => setShowOthers(true)}
              onPointerDown={() => setShowOthers(true)}
              onKeyDown={() => setShowOthers(true)}
              className="h-9 w-64 text-meta"
            >
              <option value="">Choisir…</option>
              {showOthers &&
                others
                  .filter((o) => !rows.some((r) => r.itemId === o[0]))
                  .map((o) => (
                    <option key={o[0]} value={o[0]}>
                      {o[1]}
                    </option>
                  ))}
            </Select>
          </div>
          <Button type="button" variant="secondary" size="sm" onClick={addOther} disabled={!toAdd}>
            Ajouter
          </Button>
        </div>
      )}
      {/* Écran bas (petit téléphone, paysage) : la barre prenait la moitié de l'écran et cachait les produits ; elle suit la page. */}
      <div className="sticky bottom-[var(--tabbar-h)] [@media(max-height:640px)]:static z-10 -mx-4 border-t border-border bg-surface/95 px-4 py-3 sm:-mx-6 sm:px-6 backdrop-blur">
        <Result s={s} className="mb-3" />
        {faulty[0] && (
          <NumberFault
            id={faulty[0].itemId}
            name={faulty[0].name}
            why={
              okNum(values[faulty[0].itemId]!.amount)
                ? numberFault(values[faulty[0].itemId]!.price, "prix")
                : numberFault(values[faulty[0].itemId]!.amount, "quantité")
            }
            others={faulty.length - 1}
            reveal={() => setQ("")}
          />
        )}
        {!invalid && !filled.length && !group && (
          <p className="mb-2 text-xs text-muted">Notez la quantité d&apos;au moins un produit pour valider.</p>
        )}
        {progress && franco && <MinimumBar progress={progress} min={franco.min} unit={franco.unit} className="mb-3" />}
        <div className="flex flex-wrap items-center justify-between gap-x-6 gap-y-3">
          <dl
            className="grid grid-cols-[auto_auto] gap-x-4 gap-y-0.5 text-sm sm:grid-cols-[auto_auto_auto_auto] sm:gap-x-6"
            aria-live="polite"
          >
            <dt className="text-muted">Produits ({filled.length})</dt>
            <dd className="num text-right">{formatEUR(linesHt)}</dd>
            {group ? (
              <>
                <dt className="text-muted">Frais de livraison</dt>
                <dd className="text-right text-xs text-muted">répartis sur la commande groupée</dd>
              </>
            ) : (
              <>
                <dt className="text-muted">Frais de livraison</dt>
                <dd className="num text-right">{formatEUR(fee)}</dd>
              </>
            )}
            <dt className="font-semibold">{group ? "Produits HT" : "Total HT"}</dt>
            <dd className="num text-right font-semibold">{formatEUR(group ? linesHt : linesHt.add(fee))}</dd>
            {franco && fst && (
              <>
                <dt className="text-muted">Minimum {francoAmount(franco.unit, franco.min).replace(/ HT$/, "")}</dt>
                <dd className="text-right">
                  {below ? (
                    <Badge tone="danger">manque {francoAmount(franco.unit, fst.missing).replace(/ HT$/, "")}</Badge>
                  ) : (
                    <Badge tone="success">atteint</Badge>
                  )}
                </dd>
              </>
            )}
            {supplier.cutoff && (
              <>
                <dt className="text-muted">Heure limite</dt>
                <dd className="text-right">{supplier.cutoff}</dd>
              </>
            )}
          </dl>
          <div className="flex flex-wrap items-center gap-2">
            {!group &&
              (supplier.email ? (
                <label className="flex items-center gap-2 text-xs text-muted">
                  <input type="checkbox" name="email" value="1" defaultChecked data-send-email /> Envoyer par e-mail à{" "}
                  {supplier.email}
                </label>
              ) : (
                <span className="text-xs text-muted">
                  Pas d&apos;adresse e-mail sur la fiche fournisseur : bon à transmettre vous-même.
                </span>
              ))}
            <Button type="submit" name="intent" value="save" variant="secondary" disabled={p || invalid}>
              Enregistrer
            </Button>
            {group ? (
              group.href && (
                <a
                  href={group.href}
                  className="inline-flex h-10 items-center rounded-btn border border-border bg-surface px-4 text-sm font-semibold text-fg shadow-xs hover:border-border-strong hover:bg-surface-2"
                >
                  Commande groupée{group.number ? ` ${group.number}` : ""} →
                </a>
              )
            ) : (
              <Button type="submit" name="intent" value="send" disabled={p || invalid || !filled.length}>
                Valider la commande
              </Button>
            )}
          </div>
        </div>
      </div>
    </form>
  );
}

export function ReceptionForm({
  orderId,
  lines: rawLines,
  today,
  prefill,
  deliveryNoteNumber,
  haccp = false,
}: {
  orderId: string;
  today: string;
  lines: {
    id: string;
    name: string;
    unit: string;
    quantity: string;
    unitPriceHt: string;
    packs: string | null;
    packLabel: string | null;
    /** Contrôle HACCP (v0.250) : catégorie devinée et température maximale (°C) ; null = produit sans température. */
    temp?: {
      category: string;
      label: string;
      max: string;
      /** Produit non reconnu : la température est proposée, seulement s'il est frais (CA01-03). */
      doubt?: boolean;
    } | null;
  }[];
  /** Relever les températures (droit d'enregistrer en HACCP) : elles partent au registre des contrôles à réception. */
  haccp?: boolean;
  /** Quantités et prix lus sur le bon de livraison photographié (null : valeurs de la commande). */
  prefill?: Record<string, { quantity: string; unitPriceHt: string | null }> | null;
  deliveryNoteNumber?: string | null;
}) {
  const offline = useOfflineQueue(`reception.${orderId}`, receiveOrderAction);
  const { guard } = offline;
  // Brouillon de réception (chantier appli Commande, 23/12/2026) : appli fermée au milieu d'une livraison de 30 produits,
  // tout était à refaire. La saisie reste sur l'appareil jusqu'à l'enregistrement.
  const draftKey = `altair.reception.${orderId}`;
  const send = useMemo(() => {
    const guarded = guard(receiveOrderAction);
    return async (prev: OrderState, f: FormData) => {
      try {
        return await guarded(prev, f);
      } catch (e) {
        if (isRedirect(e)) writeStored(draftKey, null);
        throw e;
      }
    };
  }, [guard, draftKey]);
  const [s, a, p] = useEnvoiGarde(send, idle);
  const aSubmit = useKeptSubmit(s, a);
  const lines = rawLines.map(inPacks);
  const [vals, setVals] = useState(() =>
    Object.fromEntries(
      lines.map((l) => {
        const pq = prefill?.[l.id]?.quantity,
          pp = prefill?.[l.id]?.unitPriceHt;
        return [
          l.id,
          {
            q: fmtQ(pq != null ? (l.size ? new D(pq).div(l.size).toString() : pq) : l.quantity),
            p: fmtQ(pp != null ? (l.size ? new D(pp).times(l.size).toString() : pp) : l.unitPriceHt),
          },
        ];
      }),
    ),
  );
  /** Valeurs envoyées en unités de stock (quantité × contenu du colis, prix du colis ÷ contenu). */
  const sentQ = (l: PackedLine<(typeof rawLines)[number]>, q: string) => (okNum(q) ? stockQuantity(l, norm(q)) : q);
  const sentP = (l: PackedLine<(typeof rawLines)[number]>, pr: string) =>
    okNum(pr) ? stockUnitPrice(l, norm(pr)) : pr;
  const total = Money.sum(
    lines.map((l) => {
      const v = vals[l.id]!;
      return okNum(v.q) && okNum(v.p) ? Money.of(new D(norm(v.q)).times(norm(v.p))).round() : Money.zero();
    }),
  );
  const ordered = Money.sum(lines.map((l) => Money.of(new D(l.quantity).times(l.unitPriceHt)).round()));
  const anyGap =
    !total.equals(ordered) ||
    lines.some((l) => {
      const v = vals[l.id]!;
      return !okNum(v.q) || !new D(norm(v.q)).eq(l.quantity);
    });
  const missingLines = lines.filter((l) => {
    const v = vals[l.id]!;
    return okNum(v.q) && new D(norm(v.q)).lt(l.quantity);
  });
  const [backorder, setBackorder] = useState(false);
  const [backorderDate, setBackorderDate] = useState("");
  const [visual, setVisual] = useState("");
  const [temps, setTemps] = useState<Record<string, string>>({});
  const [extra, setExtra] = useState<Record<string, Extra>>({});
  const [done, setDone] = useState<Set<string>>(() => new Set());
  const [openId, setOpenId] = useState<string | null>(null);
  const storedDraft = useStored(draftKey);
  const [draftSeen, setDraftSeen] = useState(false);
  const found = useMemo(
    () =>
      draftSeen
        ? null
        : parseReceptionDraft(
            storedDraft,
            rawLines.map((l) => l.id),
          ),
    [draftSeen, storedDraft, rawLines],
  );
  /** Garde la saisie d'un produit (à la fermeture de sa fenêtre). */
  const keepDraft = (doneIds: Set<string>) => {
    setDraftSeen(true);
    writeStored(draftKey, JSON.stringify({ vals, temps, extra, done: [...doneIds] } satisfies ReceptionDraft));
  };
  const openLine = lines.find((l) => l.id === openId) ?? null;
  /** Saisie d'avant l'ouverture de la fenêtre : « Annuler » la remet (avant, une quantité tapée puis annulée restait un écart). */
  const [before, setBefore] = useState<{ v: { q: string; p: string }; t?: string; x?: Extra } | null>(null);
  const openWindow = (id: string) => {
    setBefore({ v: vals[id]!, t: temps[id], x: extra[id] });
    setOpenId(id);
  };
  const cancelWindow = () => {
    if (openId && before) {
      setVals((y) => ({ ...y, [openId]: before.v }));
      setTemps((y) => ({ ...y, [openId]: before.t ?? "" }));
      setExtra((y) => ({ ...y, [openId]: before.x ?? {} }));
    }
    setOpenId(null);
  };
  /** Températures encore à relever : ni les produits déjà mesurés, ni ceux qui ne sont pas arrivés. */
  const toMeasure = haccp ? stillToMeasure(lines, vals, temps) : [];
  const measured = haccp ? lines.filter((l) => temps[l.id]?.trim()).length : 0;
  const cold = toMeasure.filter((l) => !l.temp!.doubt);
  const unsure = toMeasure.filter((l) => l.temp!.doubt);
  /** Surgelés et glaces : la valeur saisie est négative (clavier du téléphone sans signe moins). */
  const signedTemp = (l: (typeof lines)[number], v: string) => {
    const t = v.replace(",", ".").trim();
    return !t ? null : /^[+-]/.test(t) || !l.temp || Number(l.temp.max) >= 0 ? t : `-${t}`;
  };
  const tooWarm = (l: (typeof lines)[number]) => {
    const t = signedTemp(l, temps[l.id] ?? "");
    return t !== null && l.temp && /^[+-]?\d+(\.\d+)?$/.test(t) && Number(t) > Number(l.temp.max);
  };
  return (
    <form
      data-brouillon
      action={a}
      onSubmit={(e) => {
        const go = (ev: FormEvent<HTMLFormElement>) => {
          if (!offline.keepIfOffline(ev)) aSubmit(ev);
        };
        const message = receptionDoubt(
          lines.flatMap((l) => {
            const v = vals[l.id]!;
            if (!okNum(v.q) || !okNum(v.p)) return [];
            return [
              {
                name: l.name,
                unit: l.unit,
                ordered: l.quantity,
                received: norm(v.q),
                orderedPrice: l.unitPriceHt,
                receivedPrice: norm(v.p),
              },
            ];
          }),
        );
        if (message) confirmSubmit(e, { message, confirmLabel: "Oui, enregistrer", danger: false }, go);
        else go(e);
      }}
      className="space-y-4"
    >
      <OfflineNotice queue={offline} what="la réception" />
      {found && !offline.waiting && (
        <Alert tone="warning" title="Une réception commencée a été retrouvée sur cet appareil">
          <div className="mt-2 flex flex-wrap gap-2" data-reception-draft>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setVals((v) => ({ ...v, ...found.vals }));
                setTemps(found.temps);
                setExtra(found.extra);
                setDone(new Set(found.done));
                setDraftSeen(true);
              }}
            >
              Reprendre
            </Button>
            <Button
              type="button"
              size="sm"
              variant="ghost"
              onClick={() => {
                writeStored(draftKey, null);
                setDraftSeen(true);
              }}
            >
              Recommencer
            </Button>
          </div>
        </Alert>
      )}
      <input type="hidden" name="id" value={orderId} />
      {/* A-05 (audit Achats 14/12) : la réception commence par les produits ; date, heure et BL sont déjà remplis. */}
      <ReceptionMoment today={today} deliveryNoteNumber={deliveryNoteNumber} />
      {prefill && (
        <Alert tone="info" title="Quantités et prix préremplis depuis le bon de livraison lu.">
          Vérifiez d&apos;un coup d&apos;œil puis validez : un produit absent du bon est à 0.
        </Alert>
      )}
      {/* v0.257 (demande du porteur, maquette validée le 07/12/2026) : on touche chaque produit, une fenêtre s'ouvre au centre. */}
      <ul className="space-y-2" data-reception-lines>
        {lines.map((l) => {
          const v = vals[l.id]!,
            x = extra[l.id] ?? {};
          const less = okNum(v.q) && new D(norm(v.q)).lt(l.quantity);
          const gap = okNum(v.q) && !new D(norm(v.q)).eq(l.quantity);
          const priceGap = okNum(v.p) && !new D(norm(v.p)).eq(l.unitPriceHt);
          const bad = less || (okNum(v.p) && new D(norm(v.p)).gt(l.unitPriceHt)) || tooWarm(l);
          return (
            <li key={l.id}>
              <input type="hidden" name={`ro:${l.id}`} value={l.base.quantity} />
              <input type="hidden" name={`rq:${l.id}`} value={sentQ(l, v.q)} />
              <input type="hidden" name={`rp:${l.id}`} value={sentP(l, v.p)} />
              <input type="hidden" name={`rn:${l.id}`} value={x.note ?? ""} />
              <input type="hidden" name={`rk:${l.id}`} value={x.kind ?? "dlc"} />
              <input type="hidden" name={`rd:${l.id}`} value={x.dlc ?? ""} />
              <input type="hidden" name={`rl:${l.id}`} value={x.lot ?? ""} />
              {haccp && l.temp && (
                <>
                  <input type="hidden" name={`rc:${l.id}`} value={l.temp.category} />
                  <input type="hidden" name={`rt:${l.id}`} value={signedTemp(l, temps[l.id] ?? "") ?? ""} />
                </>
              )}
              <button
                type="button"
                onClick={() => openWindow(l.id)}
                data-reception-line={l.name}
                data-state={bad ? "ecart" : done.has(l.id) ? "conforme" : "a_valider"}
                className={`flex w-full items-center gap-3 rounded-2xl border px-4 py-3 text-left touch-manipulation ${bad ? "border-danger/50 bg-danger/5" : done.has(l.id) ? "border-success/40 bg-success/5" : "border-border bg-surface hover:border-accent"}`}
              >
                <span className="min-w-0 flex-1">
                  <span className="block font-semibold">{l.name}</span>
                  <span className="num block text-xs text-muted">
                    Commandé {unitCount(l.quantity, l.unit)}
                    {l.size && ` de ${unitCount(l.size.toString(), l.base.unit)}`} · {formatUnitPrice(l.unitPriceHt)} HT
                    {l.size && ` le ${l.unit.toLowerCase()}`}
                    {(gap || priceGap) && (
                      <>
                        {" "}
                        <span className="whitespace-nowrap">
                          · reçu {okNum(v.q) ? unitCount(norm(v.q), l.unit) : `${v.q} ${l.unit}`}
                        </span>
                        {priceGap && ` à ${okNum(v.p) ? formatUnitPrice(norm(v.p)) : `${v.p.trim() || "…"} €`}`}
                      </>
                    )}
                    {temps[l.id]?.trim() && <> · {signedTemp(l, temps[l.id]!)!.replace(".", ",")} °C</>}
                    {x.note && <> · « {x.note} »</>}
                  </span>
                </span>
                {bad ? (
                  <span className="flex items-center gap-1 text-xs font-bold text-danger">
                    <AlertTriangle className="h-4 w-4" aria-hidden />
                    Écart
                  </span>
                ) : done.has(l.id) ? (
                  <span className="text-xs font-bold text-success">
                    <Check aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" /> Conforme
                  </span>
                ) : (
                  <span className="text-xs font-semibold text-muted">Conforme</span>
                )}
              </button>
            </li>
          );
        })}
      </ul>
      {/* Audit ChatGPT OPS-01 (v0.563) : le contrôle visuel est déclaré, jamais supposé conforme par le logiciel. */}
      {haccp && (
        <div className="max-w-sm" data-reception-visual>
          <Label htmlFor="r-visual">Emballages et étiquettes</Label>
          <Select id="r-visual" name="rpk" value={visual} onChange={(e) => setVisual(e.target.value)}>
            <option value="">Non vérifiés</option>
            <option value="ok">Vérifiés : intacts et lisibles</option>
            <option value="ko">Problème constaté (emballage ou étiquette)</option>
          </Select>
          {visual === "ko" && (
            <p className="mt-1.5 text-xs text-muted" role="status">
              Un écart sera ouvert au registre HACCP et les responsables seront prévenus. Touchez le produit concerné
              ci-dessus pour écrire ce que vous avez vu.
            </p>
          )}
        </div>
      )}
      {openLine &&
        (() => {
          const l = openLine,
            v = vals[l.id]!,
            x = extra[l.id] ?? {};
          const setV = (patch: Partial<{ q: string; p: string }>) =>
            setVals((y) => ({ ...y, [l.id]: { ...y[l.id]!, ...patch } }));
          const setX = (patch: Partial<Extra>) => setExtra((y) => ({ ...y, [l.id]: { ...(y[l.id] ?? {}), ...patch } }));
          const q = okNum(v.q) ? new D(norm(v.q)) : null,
            pr = okNum(v.p) ? new D(norm(v.p)) : null;
          const diffQ = q ? q.minus(l.quantity) : null,
            diffP = pr ? pr.minus(l.unitPriceHt) : null;
          const step = (dir: 1 | -1) => setV({ q: fmtQ(D.max(0, (q ?? new D(0)).plus(dir)).toString()) });
          return (
            <div
              className="fixed inset-0 z-50 flex items-center justify-center bg-black/45 p-4"
              role="dialog"
              aria-modal="true"
              aria-label={l.name}
              data-reception-modal
              onClick={(e) => {
                if (e.target === e.currentTarget) cancelWindow();
              }}
            >
              <DialogKeyboard />
              <div className="max-h-[92vh] w-full max-w-md overflow-y-auto rounded-3xl bg-surface p-5 shadow-2xl">
                <h3 className="text-lg font-bold">{l.name}</h3>
                <p className="mb-4 text-xs text-muted">
                  {l.size
                    ? `Reçu par ${l.unit.toLowerCase()} de ${unitCount(l.size.toString(), l.base.unit)}, prix par ${l.unit.toLowerCase()}`
                    : `unité : ${l.unit}`}
                </p>
                {/* Sous 360 px, le nombre reçu n'avait plus de place entre « − » et « + » (C01-067). */}
                <div className="grid grid-cols-1 min-[360px]:grid-cols-[2fr_3fr] gap-2.5">
                  <div className="rounded-2xl border border-border p-3">
                    <p className="text-xs font-bold uppercase tracking-wider text-muted">Quantité commandée</p>
                    <p className="num mt-1.5 text-xl font-extrabold">{unitCount(l.quantity, l.unit)}</p>
                  </div>
                  <div
                    className={`rounded-2xl border p-3 ${diffQ?.lt(0) ? "border-danger bg-danger/8" : "border-border"}`}
                  >
                    <p
                      className={`text-xs font-bold uppercase tracking-wider ${diffQ?.lt(0) ? "text-danger" : "text-muted"}`}
                    >
                      Quantité reçue
                    </p>
                    <div className="mt-1 flex items-center justify-between gap-1">
                      <button
                        type="button"
                        onClick={() => step(-1)}
                        aria-label="Moins"
                        className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-border bg-surface text-lg font-bold text-accent touch-manipulation"
                      >
                        −
                      </button>
                      <input
                        aria-label={`Quantité reçue ${l.name}`}
                        inputMode="decimal"
                        value={v.q}
                        onChange={(e) => setV({ q: e.target.value })}
                        className={`num w-full min-w-0 bg-transparent text-center text-xl font-extrabold outline-none focus-visible:rounded focus-visible:ring-2 focus-visible:ring-accent ${diffQ?.lt(0) ? "text-danger" : ""}`}
                      />
                      <button
                        type="button"
                        onClick={() => step(1)}
                        aria-label="Plus"
                        className="grid h-11 w-11 shrink-0 place-items-center rounded-full border border-border bg-surface text-lg font-bold text-accent touch-manipulation"
                      >
                        +
                      </button>
                    </div>
                  </div>
                </div>
                {q && !q.isZero() ? (
                  <button
                    type="button"
                    onClick={() => setV({ q: "0" })}
                    className="mt-1 min-h-11 text-sm font-semibold text-danger touch-manipulation"
                    data-reception-none
                  >
                    Pas livré du tout
                  </button>
                ) : (
                  <button
                    type="button"
                    onClick={() => setV({ q: fmtQ(l.quantity) })}
                    className="mt-1 min-h-11 text-sm font-semibold text-accent touch-manipulation"
                    data-reception-all
                  >
                    Tout est arrivé
                  </button>
                )}
                {diffQ && !diffQ.isZero() && (
                  <p
                    className={`mt-1.5 flex items-center gap-1 text-xs font-semibold ${diffQ.lt(0) ? "text-danger" : "text-info"}`}
                  >
                    {diffQ.lt(0) && <AlertTriangle className="h-4 w-4" aria-hidden />}
                    {diffQ.lt(0)
                      ? `${unitCount(diffQ.abs().toString(), l.unit)} en moins : ajouté à la demande d'avoir`
                      : `${unitCount(diffQ.toString(), l.unit)} en plus`}
                  </p>
                )}
                <div className="mt-3 grid grid-cols-2 gap-2.5">
                  <div className="rounded-2xl border border-border p-3">
                    <p className="text-xs font-bold uppercase tracking-wider text-muted">Prix commandé HT</p>
                    <p className="num mt-1.5 text-xl font-extrabold">{formatUnitPrice(l.unitPriceHt)}</p>
                  </div>
                  <label
                    className={`rounded-2xl border p-3 ${diffP?.gt(0) ? "border-danger bg-danger/8" : "border-border"}`}
                  >
                    <span
                      className={`block text-xs font-bold uppercase tracking-wider ${diffP?.gt(0) ? "text-danger" : "text-muted"}`}
                    >
                      Prix reçu HT
                    </span>
                    <span className="mt-1 flex items-center">
                      <input
                        aria-label={`Prix reçu ${l.name}`}
                        inputMode="decimal"
                        value={v.p}
                        onChange={(e) => setV({ p: e.target.value })}
                        className={`num w-full bg-transparent text-xl font-extrabold outline-none focus-visible:rounded focus-visible:ring-2 focus-visible:ring-accent ${diffP?.gt(0) ? "text-danger" : ""}`}
                      />
                      <span className="text-xl font-extrabold">€</span>
                    </span>
                  </label>
                </div>
                {diffP && !diffP.isZero() && (
                  <p
                    className={`mt-1.5 flex items-center gap-1 text-xs font-semibold ${diffP.gt(0) ? "text-danger" : "text-success"}`}
                  >
                    {diffP.gt(0) && <AlertTriangle className="h-4 w-4" aria-hidden />}
                    {diffP.gt(0)
                      ? `${formatUnitPrice(diffP.toString())} de plus par ${l.size ? l.unit.toLowerCase() : l.unit} : ajouté à la demande d'avoir`
                      : `${formatUnitPrice(diffP.abs().toString())} de moins par ${l.size ? l.unit.toLowerCase() : l.unit}`}
                  </p>
                )}
                {haccp && l.temp && (
                  <div className="mt-3 flex flex-wrap items-center gap-2 text-sm" data-reception-temp={l.name}>
                    {l.temp.doubt && (
                      <p className="basis-full text-xs text-muted">Produit non reconnu. S&apos;il est frais :</p>
                    )}
                    <span className="text-muted" title={l.temp.label}>
                      Température (≤ {l.temp.max.replace(".", ",")} °C)
                    </span>
                    {Number(l.temp.max) < 0 && (
                      <span className="font-semibold text-muted" aria-hidden>
                        −
                      </span>
                    )}
                    <Input
                      aria-label={`Température ${l.name}`}
                      inputMode="decimal"
                      value={temps[l.id] ?? ""}
                      onChange={(e) => setTemps((y) => ({ ...y, [l.id]: e.target.value }))}
                      className={`h-10 w-20! text-right ${tooWarm(l) ? "border-danger" : ""}`}
                      placeholder="°C"
                    />
                    {tooWarm(l) && <span className="text-xs font-semibold text-danger">Trop chaud</span>}
                  </div>
                )}
                <textarea
                  aria-label={`Commentaire ${l.name}`}
                  value={x.note ?? ""}
                  onChange={(e) => setX({ note: e.target.value.slice(0, 200) })}
                  placeholder="Commentaire (facultatif)"
                  rows={2}
                  className="mt-3 w-full rounded-xl border border-border px-3 py-2 text-sm placeholder:text-muted"
                />
                <details className="mt-1 text-sm">
                  <summary className="cursor-pointer text-xs font-medium text-muted">
                    Date limite et n° de lot (facultatif)
                  </summary>
                  <div className="mt-2 flex flex-wrap gap-2">
                    <select
                      aria-label={`Type de date limite ${l.name}`}
                      value={x.kind ?? "dlc"}
                      onChange={(e) => setX({ kind: e.target.value })}
                      className="h-10 rounded-btn border border-border px-1 text-xs"
                    >
                      <option value="dlc">DLC</option>
                      <option value="ddm">DDM</option>
                    </select>
                    <Input
                      aria-label={`Date limite ${l.name}`}
                      type="date"
                      min={today}
                      value={x.dlc ?? ""}
                      onChange={(e) => setX({ dlc: e.target.value })}
                      className="h-10 w-36! text-xs"
                    />
                    <Input
                      aria-label={`Numéro de lot ${l.name}`}
                      maxLength={60}
                      {...CODE_INPUT}
                      value={x.lot ?? ""}
                      onChange={(e) => setX({ lot: e.target.value })}
                      placeholder="N° de lot"
                      className="h-10 w-28! text-xs"
                    />
                  </div>
                </details>
                {(!okNum(v.q) || !okNum(v.p)) && (
                  <p className="mt-3 text-sm text-danger" role="status" data-reception-fault>
                    Pour enregistrer :{" "}
                    {!okNum(v.q) && !v.q.trim()
                      ? "indiquez la quantité reçue, ou 0 si rien n'est arrivé."
                      : !okNum(v.q)
                        ? numberFault(v.q, "quantité")
                        : !v.p.trim()
                          ? "indiquez le prix reçu (celui de la commande s'il n'a pas changé)."
                          : numberFault(v.p, "prix")}
                  </p>
                )}
                <div className="mt-4 grid grid-cols-2 gap-2">
                  <Button type="button" variant="secondary" onClick={cancelWindow} data-dialog-close>
                    Annuler
                  </Button>
                  <Button
                    type="button"
                    disabled={!okNum(v.q) || !okNum(v.p)}
                    onClick={() => {
                      const next = new Set(done).add(l.id);
                      setDone(next);
                      keepDraft(next);
                      setOpenId(null);
                    }}
                    data-reception-save
                  >
                    Enregistrer
                  </Button>
                </div>
                <p className="mt-2 text-center text-xs text-muted">
                  Les écarts vont dans la demande d&apos;avoir de cette réception à la validation ; vous la relisez puis
                  l&apos;envoyez en un clic.
                </p>
              </div>
            </div>
          );
        })()}
      {measured > 0 && cold.length + unsure.length === 0 && (
        <p className="text-sm font-medium text-success" role="status" data-reception-measured>
          <Check aria-hidden className="inline h-4 w-4 -mt-0.5 shrink-0" />{" "}
          {pluriel(measured, "température relevée", "températures relevées")}
        </p>
      )}
      {cold.length + unsure.length > 0 && (
        <div
          className="flex flex-wrap items-end gap-3 rounded-xl border border-border bg-surface-2/60 px-4 py-3 text-sm"
          data-reception-haccp
        >
          <p className="min-w-60 flex-1 text-muted">
            <span className="font-medium text-fg">Températures HACCP</span> :{" "}
            {cold.length > 0 &&
              `relevez ${cold.length > 1 ? `celles des ${cold.length} produits frais ou surgelés` : "celle du produit frais ou surgelé"}. `}
            {unsure.length > 0 && (
              <span data-reception-doubt>
                {unsure.length > 3 ? `${unsure.length} produits non reconnus` : unsure.map((l) => l.name).join(", ")} :
                relevez aussi la température si c&apos;est un produit frais.{" "}
              </span>
            )}
            Tout va directement au registre des contrôles à réception.
          </p>
        </div>
      )}
      {missingLines.length > 0 && (
        <div className="rounded-xl border border-warning/40 bg-warning/8 px-4 py-3" data-backorder-choice>
          <label className="flex items-start gap-3 text-sm font-medium text-fg">
            <input
              type="checkbox"
              name="backorder"
              value="1"
              checked={backorder}
              onChange={(e) => setBackorder(e.target.checked)}
              className="mt-0.5 h-5 w-5 accent-[var(--color-accent)]"
            />
            <span>
              Le manquant arrivera plus tard ({missingLines.length} produit{missingLines.length > 1 ? "s" : ""})
              <span className="block text-xs font-normal text-muted">
                ALTAIR crée un reliquat : un bon « envoyée » pour le reste, déjà compté « en livraison ». Sinon, le
                manquant est considéré comme perdu (demande d&apos;avoir possible).
              </span>
            </span>
          </label>
          {backorder && (
            <div className="mt-2 pl-8">
              <Label htmlFor="r-bo-date">Livraison du reliquat prévue le</Label>
              <Input
                id="r-bo-date"
                type="date"
                name="backorderDate"
                min={today}
                value={backorderDate}
                onChange={(e) => setBackorderDate(e.target.value)}
                className="h-11 w-44! lg:h-9"
              />
              <HolidayDelivery date={backorderDate} />
              <p className="mt-1 text-xs text-muted">Sans date : le prochain jour de livraison du fournisseur.</p>
            </div>
          )}
        </div>
      )}
      {/* Écran bas (petit téléphone, paysage) : la barre prenait la moitié de l'écran et cachait les produits ; elle suit la page. */}
      <div className="sticky bottom-[var(--tabbar-h)] [@media(max-height:640px)]:static z-10 -mx-4 border-t border-border bg-surface/95 px-4 py-3 sm:-mx-6 sm:px-6 backdrop-blur">
        <Result s={s} className="mb-3" />
        <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2">
          <p className="text-sm">
            Livré : <span className="num font-semibold">{formatEUR(total)}</span> HT{" "}
            <span className="text-muted">· commandé {formatEUR(ordered)}</span>
            {!total.equals(ordered) && (
              <Badge tone="warning" className="ml-2">
                écart {formatEUR(total.sub(ordered))}
              </Badge>
            )}
          </p>
          <Button type="submit" disabled={p} className="w-full sm:w-auto" data-reception-submit>
            {p
              ? "Enregistrement…"
              : anyGap || visual === "ko" || lines.some((l) => tooWarm(l))
                ? "Valider la réception"
                : "Tout est conforme"}
          </Button>
        </div>
      </div>
      <p className="text-xs text-muted">
        Mettez 0 pour un produit non livré (ou la quantité réellement reçue pour une livraison partielle). La réception
        entre dans le stock et fige la commande. Date limite et n° de lot sont facultatifs : renseignés, ils alimentent
        l&apos;alerte de péremption (Inventaire › Dates limites).
      </p>
    </form>
  );
}

export function CancelOrderForm({ id }: { id: string }) {
  const [s, a, p] = useActionState(sansCoupure(cancelOrderAction), idle);
  const aSubmit = useKeptSubmit(s, a);
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(true)}>
        Annuler la commande
      </Button>
    );
  return (
    <form action={a} onSubmit={aSubmit} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <Input
        name="reason"
        aria-label="Motif d'annulation"
        placeholder="Motif de l'annulation"
        className="h-9 w-56 text-sm"
        required
        minLength={3}
      />
      <Button type="submit" variant="secondary" size="sm" disabled={p}>
        Confirmer l&apos;annulation
      </Button>
      {s.message && (
        <span
          role={s.status === "error" ? "alert" : "status"}
          className={`text-xs ${s.status === "error" ? "text-danger" : "text-success"}`}
        >
          {s.message}
        </span>
      )}
    </form>
  );
}

export function PrintButton() {
  return (
    <Button type="button" variant="secondary" size="sm" onClick={() => window.print()} className="print:hidden">
      <Printer className="h-4 w-4" /> Imprimer / PDF
    </Button>
  );
}

/** Commander à nouveau : mêmes produits et quantités, derniers prix connus, nouveau brouillon à vérifier avant validation. */
export function ReorderForm({ id, defaultDate, today }: { id: string; defaultDate: string; today: string }) {
  const [s, action, pending] = useActionState(sansCoupure(reorderAction, { uneFois: true }), idle);
  const [date, setDate] = useState(defaultDate);
  const actionSubmit = useKeptSubmit(s, action);
  return (
    <form action={action} onSubmit={actionSubmit} className="space-y-2" data-reorder-form>
      <input type="hidden" name="id" value={id} />
      <div>
        <Label htmlFor="ro-date" required>
          Livraison souhaitée
        </Label>
        <Input
          id="ro-date"
          name="expectedDate"
          type="date"
          required
          min={today}
          value={date}
          onChange={(e) => setDate(e.target.value)}
        />
        <HolidayDelivery date={date} />
      </div>
      <Button type="submit" variant="secondary" size="sm" disabled={pending}>
        {pending ? "Préparation…" : "Commander à nouveau"}
      </Button>
      <Result s={s} />
    </form>
  );
}

const NOTE_PHOTO = { maxSide: 2000, quality: 0.85 };
/** Photo prise de travers : redressée sur l'appareil, puis relue une seule fois. Coupure de réseau : voir `sansCoupure`. */
const readNote = (p: OrderState, f: FormData): Promise<OrderState> =>
  scanDeliveryNoteAction(p, f).then(async (r) => {
    const photo = f.get("file");
    if (!r?.turn || !(photo instanceof File)) return r;
    const upright = await shrinkPhoto(photo, { ...NOTE_PHOTO, turn: r.turn });
    // Navigateur incapable de la tourner : elle part telle quelle, et le refus est enregistré comme d'habitude.
    if (upright !== photo)
      f.set("file", new File([upright], photo.name, { type: "image/jpeg", lastModified: photo.lastModified }));
    f.set("redressee", "1");
    return scanDeliveryNoteAction(p, f);
  });

export function DeliveryNoteForm({
  orderId,
  hasScan,
  nextPage = false,
}: {
  orderId: string;
  hasScan: boolean;
  /** Ajoute une page au bon déjà lu au lieu de le remplacer. */
  nextPage?: boolean;
}) {
  const [s, a, p] = useActionState(sansCoupure(readNote, { uneFois: true }), idle);
  const [busy, setBusy] = useState(false);
  const onFile = async (f: File) => {
    setBusy(true);
    const blob = f.type.startsWith("image/") ? await shrinkPhoto(f, NOTE_PHOTO) : f;
    const fd = new FormData();
    fd.set("id", orderId);
    if (nextPage) fd.set("page", "suivante");
    fd.set(
      "file",
      blob === f ? f : new File([blob], "bon-de-livraison.jpg", { type: blob.type, lastModified: f.lastModified }),
    );
    startTransition(() => a(fd));
    setBusy(false);
  };
  return (
    <div className="space-y-2" data-delivery-note-form>
      <PhotoButtons
        main={!hasScan}
        onFile={(f) => void onFile(f)}
        busy={p || busy ? "Lecture en cours…" : null}
        message={s.message}
        take={
          nextPage
            ? "Photographier la page suivante"
            : hasScan
              ? "Reprendre le bon depuis le début"
              : "Photographier le bon de livraison"
        }
        choose={
          nextPage ? "Ajouter une page" : hasScan ? "Remplacer par un autre fichier" : "Choisir une photo ou un PDF"
        }
        accept="image/jpeg,image/png,image/webp,application/pdf"
      />
      {!hasScan && (
        <p className="text-xs text-muted">
          Photo à plat, en entier et nette, ou PDF. ALTAIR lit chaque ligne et la compare à la commande : manquants,
          quantités et prix au centime. Un bon de plusieurs pages se photographie page après page.
        </p>
      )}
      <Result s={s} />
    </div>
  );
}
