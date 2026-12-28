"use client";
import { trouveMots } from "@/lib/format/sans-accent";
import { closeNames } from "@/lib/purchasing/product-search";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { francoStatus, type Franco } from "@/lib/purchasing/franco";
import { useActionState, useMemo, useState } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { useDraft } from "@/lib/react/use-draft";
import { parseOrderDraft, type OrderDraft } from "@/lib/purchasing/form-drafts";
import { saveOrderAction, type OrderState } from "./actions";
import { D, Money, deliveryFee, type DeliveryFeeRule } from "@/lib/finance";
import { frPrice } from "@/lib/ui/quantity-input";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { writeStored } from "@/lib/react/use-stored";
import { isRedirect } from "@/lib/purchasing/offline-send";
import { fmtQ, idle, norm, okNum } from "./formulaire-commun";
import { otherRow, type CatalogRow, type OtherItem } from "./editeur-produits";

/** Produits dessinés d'un coup dans un brouillon de commande. */
const ORDER_STEP = 40;

export type OrderEditorProps = {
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
};

/** Saisie d'un bon de commande : lignes, total, frais, minimum du fournisseur et brouillon gardé sur l'appareil. */
export function useOrderEditor({ catalog, others, initial, supplier, group, draftKey = null }: OrderEditorProps) {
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
  const matches = (r: (typeof rows)[number]) => trouveMots(`${r.name} ${r.supplierRef ?? ""}`, q);
  const close =
    q && !rows.some(matches)
      ? closeNames(
          rows.map((r) => r.name),
          q,
        )
      : null;
  const shown = rows.filter(
    (r) => (!q || (close ? close.has(r.name) : matches(r))) && (!onlyFilled || lineHt(r) || faulty.includes(r)),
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
    // Recherche ou « Masquer les produits sans quantité » : la ligne ajoutée restait invisible (CMD-371).
    setQ("");
    setOnlyFilled(false);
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
  const showMore = () => setLimit((n) => n + ORDER_STEP);
  return {
    s,
    a,
    p,
    showMore,
    aSubmit,
    head,
    setHead,
    rows,
    values,
    q,
    setQ,
    setLimit,
    onlyFilled,
    setOnlyFilled,
    toAdd,
    setToAdd,
    showOthers,
    setShowOthers,
    set,
    lineHt,
    filled,
    linesHt,
    fee,
    franco,
    fst,
    below,
    progress,
    faulty,
    invalid,
    payload,
    shown,
    close,
    drawn,
    loadSuggestions,
    addOther,
    suggestions,
    setSent,
    draft,
    found,
    resume,
  };
}

export type OrderEditorState = ReturnType<typeof useOrderEditor>;
