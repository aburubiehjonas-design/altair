"use client";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { Img } from "@/components/ui/img";
import { useActionState, useMemo, useState, type FormEvent } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { useRevokeDropped } from "@/lib/react/use-object-urls";
import { Plus, Trash2 } from "lucide-react";
import {
  addCreditPhotoAction,
  cancelCreditReceiptAction,
  closeCreditRequestAction,
  createCreditRequestAction,
  recordCreditReceiptAction,
  waiveCreditRemainderAction,
  type CreditState,
} from "./actions";
import { PhotoButtons } from "@/components/purchasing/photo-buttons";
import { shrinkPhoto } from "@/lib/web/shrink-photo";
import { Alert, Button, Input, Label, Select } from "@/components/ui/primitives";
import { Stepper } from "@/components/ui/stepper";
import { D } from "@/lib/finance/decimal";
import { Money, formatEUR } from "@/lib/finance/money";
import { DraftFound, clearingDraft, useKeptDraft } from "@/components/ui/kept-draft";
import { parseCreditDraft, type CreditDraft } from "@/lib/purchasing/form-drafts";
import { useKeptSubmit } from "@/components/ui/kept-submit";

const idle: CreditState = { status: "idle", message: null };
const norm = (v: string) => typedNumber(v);
const fr = (v: string) => v.replace(".", ",");
const cell = "h-10 text-meta xl:h-9";
/** Sous l'ordinateur, chaque case porte son titre : le tableau n'a plus de ligne d'en-tête (C03-265). */
const Titre = ({ children }: { children: string }) => (
  <span className="mb-1 block text-xs font-medium text-muted xl:hidden" aria-hidden>
    {children}
  </span>
);
const GRID = "md:grid-cols-12 xl:grid-cols-[minmax(0,2fr)_10rem_9.5rem_5rem_7rem_6.5rem_2.25rem]";

export type CreditLineInit = {
  itemId: string | null;
  label: string;
  unit: string;
  category: string;
  reason: string;
  quantity: string;
  unitPriceHt: string;
  note: string;
  /** Erreur de prix (v0.250) : prix mercuriale et prix du BL ; le prix réclamé est leur différence. */
  expectedUnitPriceHt?: string | null;
  deliveredUnitPriceHt?: string | null;
};
type Line = CreditLineInit & { key: number };
type Item = { id: string; name: string; unit: string; category: string };

let seq = 1;
const withKey = (l: CreditLineInit): Line => ({
  ...l,
  key: seq++,
  quantity: fr(l.quantity),
  unitPriceHt: fr(l.unitPriceHt),
  expectedUnitPriceHt: l.expectedUnitPriceHt ? fr(l.expectedUnitPriceHt) : "",
  deliveredUnitPriceHt: l.deliveredUnitPriceHt ? fr(l.deliveredUnitPriceHt) : "",
});
const isNum = (v: string) => /^\d+(\.\d+)?$/.test(v);
/** Différence prix du BL − prix mercuriale (erreur de prix), ou null tant qu'un des deux manque. */
function priceGap(l: Line): D | null {
  if (l.reason !== "erreur_prix") return null;
  const e = norm(l.expectedUnitPriceHt ?? ""),
    d = norm(l.deliveredUnitPriceHt ?? "");
  return isNum(e) && isNum(d) ? new D(d).minus(e) : null;
}
const unitPrice = (l: Line) => {
  const g = priceGap(l);
  return g ? g.toFixed() : norm(l.unitPriceHt);
};

function amount(l: Line): Money | null {
  const q = norm(l.quantity),
    p = unitPrice(l);
  if (!/^\d+(\.\d+)?$/.test(q) || !/^\d+(\.\d+)?$/.test(p)) return null;
  return Money.of(new D(q).times(p)).round();
}

const REMOVABLE = ["abime", "non_conforme", "dlc_courte", "autre"];

export function CreditRequestForm({
  establishments,
  suppliers,
  items,
  reasons,
  defaults,
  initialLines,
  receivedLines,
  reference,
  canAdjustStock,
  mercuriale = {},
  draftKey,
}: {
  establishments: { id: string; name: string }[];
  suppliers: { id: string; name: string }[];
  items: Item[];
  reasons: readonly { code: string; label: string }[];
  defaults: {
    establishmentId: string;
    supplierId: string;
    requestDate: string;
    purchaseOrderId: string | null;
    invoiceId: string | null;
  };
  initialLines: CreditLineInit[];
  receivedLines: CreditLineInit[];
  reference: string | null;
  canAdjustStock: boolean;
  /** Prix mercuriale du fournisseur par produit (prix par unité de stock), pour préremplir une erreur de prix. */
  mercuriale?: Record<string, string>;
  /** Saisie gardée sur l'appareil sous cette clé jusqu'à l'enregistrement. */
  draftKey: string;
}) {
  const send = useMemo(() => clearingDraft(draftKey, createCreditRequestAction), [draftKey]);
  const [s, a, p] = useActionState(sansCoupure(send, { uneFois: true }), idle);
  const aSubmit = useKeptSubmit(s, a);
  const locked = !!(defaults.purchaseOrderId || defaults.invoiceId);
  const [head, setHead] = useState({
    establishmentId: defaults.establishmentId,
    supplierId: defaults.supplierId,
    requestDate: defaults.requestDate,
    comment: "",
  });
  // Restaurant changé dans l'en-tête : la page n'est pas rechargée, le formulaire suit (audit 360°, C11-087).
  if (useChanged(defaults.establishmentId)) setHead({ ...head, establishmentId: defaults.establishmentId });
  const [removeFromStock, setRemoveFromStock] = useState(false);
  const blank = (): CreditLineInit => ({
    itemId: null,
    label: "",
    unit: "kg",
    category: "food",
    reason: reasons[0]?.code ?? "manquant",
    quantity: "1",
    unitPriceHt: "",
    note: "",
  });
  const [lines, setLines] = useState<Line[]>(() =>
    (initialLines.length ? initialLines : locked ? [] : [blank()]).map(withKey),
  );
  const current: CreditDraft = {
    head,
    removeFromStock,
    lines: lines.map(({ key: _k, ...l }) => ({
      itemId: l.itemId,
      label: l.label,
      unit: l.unit,
      category: l.category,
      reason: l.reason,
      quantity: l.quantity,
      unitPriceHt: l.unitPriceHt,
      note: l.note,
      expectedUnitPriceHt: l.expectedUnitPriceHt ?? "",
      deliveredUnitPriceHt: l.deliveredUnitPriceHt ?? "",
    })),
  };
  const draft = useKeptDraft(draftKey, JSON.stringify(initialLines), current, parseCreditDraft);
  const update = (key: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  // Prix mercuriale du fournisseur choisi à l'ouverture seulement (un autre fournisseur : prix à saisir).
  const mercu = (itemId: string | null) =>
    head.supplierId === defaults.supplierId && itemId && mercuriale[itemId]
      ? fr(new D(mercuriale[itemId]!).toDecimalPlaces(4).toString())
      : "";
  const pickLabel = (key: number, label: string) => {
    const it = items.find((i) => i.name.toLowerCase() === label.trim().toLowerCase());
    setLines((ls) =>
      ls.map((l) => {
        if (l.key !== key) return l;
        const next = it
          ? { ...l, label, itemId: it.id, unit: it.unit, category: it.category }
          : { ...l, label, itemId: null };
        return next.reason === "erreur_prix" && !next.expectedUnitPriceHt
          ? { ...next, expectedUnitPriceHt: mercu(next.itemId) }
          : next;
      }),
    );
  };
  const pickReason = (key: number, reason: string) =>
    setLines((ls) =>
      ls.map((l) =>
        l.key !== key
          ? l
          : reason === "erreur_prix"
            ? { ...l, reason, expectedUnitPriceHt: l.expectedUnitPriceHt || mercu(l.itemId) }
            : { ...l, reason },
      ),
    );
  const amounts = lines.map(amount);
  const total = useMemo(() => (amounts.every((x) => x) ? Money.sum(amounts as Money[]) : null), [amounts]);
  // Bouton grisé : dire laquelle des lignes l'empêche, et pourquoi.
  const blocking = amounts.findIndex((x) => !x);
  const missing = !lines.length
    ? "Ajoutez au moins un produit."
    : blocking >= 0
      ? isNum(norm(lines[blocking]!.quantity))
        ? `Pour créer la demande, indiquez le prix HT de la ligne ${blocking + 1} (ex. 9,10).`
        : `Pour créer la demande, corrigez la quantité de la ligne ${blocking + 1} (ex. 1,5).`
      : total?.isZero()
        ? "Le total demandé est de 0 € : vérifiez les quantités et les prix."
        : null;
  const removable = lines.filter((l) => l.itemId && REMOVABLE.includes(l.reason));
  const payload = JSON.stringify({
    ...head,
    removeFromStock: removeFromStock && removable.length > 0,
    purchaseOrderId: defaults.purchaseOrderId,
    invoiceId: defaults.invoiceId,
    lines: lines.map(({ key: _k, ...l }) => ({
      ...l,
      quantity: norm(l.quantity),
      unitPriceHt: unitPrice({ ...l, key: 0 }),
      expectedUnitPriceHt: l.reason === "erreur_prix" ? norm(l.expectedUnitPriceHt ?? "") || null : null,
      deliveredUnitPriceHt: l.reason === "erreur_prix" ? norm(l.deliveredUnitPriceHt ?? "") || null : null,
    })),
  });

  return (
    <form data-brouillon="" action={a} onSubmit={aSubmit} className="space-y-5">
      {draft.found && (
        <DraftFound
          title="Une demande commencée a été retrouvée sur cet appareil"
          onTake={() => {
            const f = draft.found!;
            setHead(locked ? { ...head, requestDate: f.head.requestDate, comment: f.head.comment } : f.head);
            setRemoveFromStock(f.removeFromStock);
            setLines(f.lines.map((l) => ({ ...l, key: seq++ })));
          }}
          onDrop={draft.drop}
        />
      )}
      <input type="hidden" name="payload" value={payload} />
      <datalist id="cr-items">
        {items.map((i) => (
          <option key={i.id} value={i.name}>
            {i.unit}
          </option>
        ))}
      </datalist>
      {reference && (
        <Alert tone="info" title={reference}>
          Lignes proposées d&apos;après les écarts constatés : gardez celles à réclamer et ajustez quantités et prix.
        </Alert>
      )}
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        <div>
          <Label htmlFor="cr-sup" required>
            Fournisseur
          </Label>
          <Select
            id="cr-sup"
            disabled={locked}
            value={head.supplierId}
            onChange={(e) => setHead({ ...head, supplierId: e.target.value })}
            required
          >
            <option value="">Choisir un fournisseur…</option>
            {suppliers.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="cr-est" required>
            Établissement
          </Label>
          <Select
            id="cr-est"
            disabled={locked}
            value={head.establishmentId}
            onChange={(e) => setHead({ ...head, establishmentId: e.target.value })}
          >
            {establishments.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="cr-date" required>
            Date de la demande
          </Label>
          <Input
            id="cr-date"
            type="date"
            value={head.requestDate}
            max={defaults.requestDate}
            onChange={(e) => setHead({ ...head, requestDate: e.target.value })}
          />
        </div>
      </div>

      <div className="rounded-xl border border-border">
        <div
          className={`${GRID} hidden gap-x-2 rounded-t-xl border-b border-border bg-surface-2/70 px-3 py-2.5 text-xs font-semibold text-muted xl:grid`}
          aria-hidden
        >
          <span>Produit</span>
          <span>Motif</span>
          <span>Quantité</span>
          <span>Unité</span>
          <span className="text-right">Prix HT</span>
          <span className="text-right">Montant HT</span>
          <span />
        </div>
        <ul className="divide-y divide-border/60">
          {lines.map((l, i) => (
            <li key={l.key} className={`${GRID} grid grid-cols-2 items-start gap-x-2 gap-y-2 px-3 py-2.5`}>
              <div className="col-span-2 md:col-span-7 xl:col-span-1">
                <Titre>Produit</Titre>
                <Input
                  aria-label={`Produit ${i + 1}`}
                  list="cr-items"
                  value={l.label}
                  onChange={(e) => pickLabel(l.key, e.target.value)}
                  placeholder="Nom du produit"
                  className={cell}
                />
                <Input
                  aria-label={`Précision ${i + 1}`}
                  value={l.note}
                  onChange={(e) => update(l.key, { note: e.target.value })}
                  placeholder="Précision (facultatif)"
                  className="mt-1 h-8 text-xs"
                />
              </div>
              <div className="col-span-2 md:col-span-5 xl:col-span-1">
                <Titre>Motif</Titre>
                <Select
                  aria-label={`Motif ${i + 1}`}
                  value={l.reason}
                  onChange={(e) => pickReason(l.key, e.target.value)}
                  className={cell}
                >
                  {reasons.map((r) => (
                    <option key={r.code} value={r.code}>
                      {r.label}
                    </option>
                  ))}
                </Select>
              </div>
              <div className="md:col-span-4 xl:col-span-1">
                <Titre>Quantité</Titre>
                <Stepper
                  label={`Quantité ${i + 1}`}
                  value={l.quantity}
                  onChange={(v) => update(l.key, { quantity: v })}
                  size="sm"
                />
              </div>
              <div className="md:col-span-2 xl:col-span-1">
                <Titre>Unité</Titre>
                <Input
                  aria-label={`Unité ${i + 1}`}
                  value={l.unit}
                  disabled={!!l.itemId}
                  onChange={(e) => update(l.key, { unit: e.target.value })}
                  className={`${cell} xl:px-2`}
                />
              </div>
              <div className="md:col-span-2 xl:col-span-1">
                <Titre>{l.reason === "erreur_prix" ? "Écart HT" : "Prix HT"}</Titre>
                {l.reason === "erreur_prix" ? (
                  <p className="num text-right text-meta leading-10 text-muted xl:h-9 xl:leading-9" data-credit-gap>
                    {priceGap(l) ? `${fr(priceGap(l)!.toDecimalPlaces(4).toString())} €` : "—"}
                  </p>
                ) : (
                  <Input
                    aria-label={`Prix HT ${i + 1}`}
                    inputMode="decimal"
                    value={l.unitPriceHt}
                    onChange={(e) => update(l.key, { unitPriceHt: e.target.value })}
                    placeholder="0,00"
                    className={`${cell} text-right`}
                  />
                )}
              </div>
              <div className="text-right md:col-span-3 xl:col-span-1">
                <Titre>Montant HT</Titre>
                <p className="num font-medium leading-10 xl:h-9 xl:leading-9 xl:font-normal">
                  {amounts[i] ? formatEUR(amounts[i]!) : "—"}
                </p>
              </div>
              <button
                type="button"
                aria-label={`Retirer la ligne ${i + 1}`}
                onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                className="col-span-2 flex h-10 items-center justify-center gap-1 rounded-btn text-xs text-muted hover:bg-surface-2 hover:text-danger md:col-span-1 md:mt-5 xl:mt-0 xl:w-9"
              >
                <Trash2 className="h-4 w-4" aria-hidden />
                <span className="md:hidden">Retirer la ligne</span>
              </button>
              {l.reason === "erreur_prix" && (
                <div
                  className="col-span-2 flex flex-wrap items-end gap-3 rounded-lg bg-surface-2/60 px-3 py-2 md:col-span-12 xl:col-span-7"
                  data-credit-price-gap
                >
                  <label className="text-xs text-muted">
                    Prix mercuriale HT
                    <Input
                      aria-label={`Prix mercuriale ${i + 1}`}
                      inputMode="decimal"
                      value={l.expectedUnitPriceHt ?? ""}
                      onChange={(e) => update(l.key, { expectedUnitPriceHt: e.target.value })}
                      placeholder="Prix convenu"
                      className="mt-1 h-9 w-28 text-right text-meta"
                    />
                  </label>
                  <label className="text-xs text-muted">
                    Prix du BL HT
                    <Input
                      aria-label={`Prix du BL ${i + 1}`}
                      inputMode="decimal"
                      value={l.deliveredUnitPriceHt ?? ""}
                      onChange={(e) => update(l.key, { deliveredUnitPriceHt: e.target.value })}
                      placeholder="Prix livré"
                      className="mt-1 h-9 w-28 text-right text-meta"
                    />
                  </label>
                  <p className="pb-2 text-sm">
                    {(() => {
                      const g = priceGap(l);
                      return g === null ? (
                        <span className="text-muted">Différence calculée automatiquement</span>
                      ) : g.lte(0) ? (
                        <span className="text-danger">Le prix du BL doit dépasser la mercuriale</span>
                      ) : (
                        <>
                          Différence{" "}
                          <span className="num font-semibold">{fr(g.toDecimalPlaces(4).toString())} € HT</span> par{" "}
                          {l.unit}
                        </>
                      );
                    })()}
                  </p>
                </div>
              )}
            </li>
          ))}
        </ul>
        <div className="flex justify-between gap-3 border-t border-border px-3 py-3 font-semibold">
          <span>Total demandé HT</span>
          <span className="num">{total ? formatEUR(total) : "—"}</span>
        </div>
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <Button type="button" variant="secondary" size="sm" onClick={() => setLines((ls) => [...ls, withKey(blank())])}>
          <Plus className="h-4 w-4" /> Ajouter une ligne
        </Button>
        {receivedLines.length > 0 && (
          <Select
            aria-label="Ajouter un produit livré"
            value=""
            onChange={(e) => {
              const r = receivedLines[Number(e.target.value)];
              if (r) setLines((ls) => [...ls, withKey(r)]);
            }}
            className="h-9 w-64 text-meta"
          >
            <option value="">Ajouter un produit livré…</option>
            {receivedLines.map((r, i) => (
              <option key={i} value={i}>
                {r.label}
              </option>
            ))}
          </Select>
        )}
      </div>
      {canAdjustStock && removable.length > 0 && (
        <label className="flex items-start gap-2 rounded-xl border border-border bg-surface-2/60 px-3 py-2.5 text-sm">
          <input
            type="checkbox"
            className="mt-0.5 h-4 w-4"
            checked={removeFromStock}
            onChange={(e) => setRemoveFromStock(e.target.checked)}
          />
          <span>
            <span className="font-medium">Retirer du stock / renvoyer au fournisseur</span>
            <br />
            <span className="text-xs text-muted">
              {removable.length} ligne{removable.length > 1 ? "s" : ""} (abîmé, non conforme, date courte, autre) :
              enregistrée{removable.length > 1 ? "s" : ""} en perte « retour fournisseur ». Si la demande est annulée,
              la marchandise revient dans le stock.
            </span>
          </span>
        </label>
      )}
      <div>
        <Label htmlFor="cr-comment">Commentaire au fournisseur</Label>
        <Input
          id="cr-comment"
          value={head.comment}
          onChange={(e) => setHead({ ...head, comment: e.target.value })}
          placeholder="Facultatif"
        />
      </div>
      {missing && !p && <p className="text-sm text-muted">{missing}</p>}
      <Button type="submit" disabled={p || !lines.length || !total || total.isZero()}>
        {p ? "Enregistrement…" : "Créer la demande d'avoir"}
      </Button>
      <div aria-live="polite">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
      </div>
    </form>
  );
}

export function CloseCreditForm({ id, partial = false }: { id: string; partial?: boolean }) {
  const [s, a, p] = useActionState(sansCoupure(closeCreditRequestAction), idle);
  const aSubmit = useKeptSubmit(s, a);
  const [mode, setMode] = useState<"refused" | "cancelled" | null>(null);
  if (!mode)
    return (
      <div className="flex flex-wrap gap-2">
        <Button type="button" variant="ghost" size="sm" onClick={() => setMode("refused")}>
          {partial ? "Le fournisseur refuse le reste" : "Le fournisseur refuse"}
        </Button>
        {!partial && (
          <Button type="button" variant="ghost" size="sm" onClick={() => setMode("cancelled")}>
            Annuler la demande
          </Button>
        )}
      </div>
    );
  return (
    <form action={a} onSubmit={aSubmit} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <input type="hidden" name="outcome" value={mode} />
      <Input
        name="reason"
        aria-label={mode === "refused" ? "Réponse du fournisseur" : "Motif d'annulation"}
        placeholder={mode === "refused" ? "Réponse du fournisseur" : "Motif de l'annulation"}
        className="h-9 w-56 text-sm"
        required
        minLength={3}
      />
      <Button type="submit" variant="secondary" size="sm" disabled={p}>
        {mode === "refused" ? "Enregistrer le refus" : "Confirmer l'annulation"}
      </Button>
      <Button type="button" variant="ghost" size="sm" onClick={() => setMode(null)}>
        Retour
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

/** Ajouter une photo à la demande (appareil photo ou photo déjà prise), réduite avant l'envoi. */
export function CreditPhotoForm({ id }: { id: string }) {
  const [s, dispatch, pending] = useActionState(sansCoupure(addCreditPhotoAction, { uneFois: true }), idle);
  const [photo, setPhoto] = useState<File | null>(null);
  const [preview, setPreview] = useState<string | null>(null);
  if (useChanged(s) && s.status === "success") {
    setPhoto(null);
    setPreview(null);
  }
  useRevokeDropped(useMemo(() => (preview ? [preview] : []), [preview]));
  const onFile = async (f: File) => {
    const b = await shrinkPhoto(f);
    // Date de la photo gardée : renvoyée après une coupure, elle est reconnue et n'est jointe qu'une fois.
    setPhoto(new File([b], "avoir.jpg", { type: b.type || "image/jpeg", lastModified: f.lastModified }));
    setPreview(URL.createObjectURL(b));
  };
  const submit = (fd: FormData) => {
    if (photo) fd.set("photo", photo);
    dispatch(fd);
  };
  return (
    <form action={submit} className="space-y-2" data-credit-photo-form>
      <input type="hidden" name="id" value={id} />
      {preview && (
        <Img src={preview} alt="Photo à joindre" className="h-16 w-16 rounded-xl border border-border object-cover" />
      )}
      <PhotoButtons
        onFile={(f) => void onFile(f)}
        take={preview ? "Reprendre la photo" : "Prendre une photo"}
        accept="image/*"
      />
      {photo && (
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? "Envoi…" : "Joindre la photo"}
        </Button>
      )}
      <div aria-live="polite">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
      </div>
    </form>
  );
}

const parisToday = () => new Intl.DateTimeFormat("en-CA", { timeZone: "Europe/Paris" }).format(new Date());

/**
 * Noter un avoir reçu du fournisseur (audit Achats du 20/12/2026, AV-01) : numéro, date, montant HT. Le reste à récupérer est
 * proposé par défaut ; un montant plus petit laisse la demande ouverte (« Avoir partiel reçu »).
 */
export function CreditReceiptForm({
  id,
  remaining,
  minDate,
  prefill,
}: {
  id: string;
  remaining: string;
  minDate: string;
  /** Avoir lu dans Pennylane (lot 3) : numéro, date et montant HT proposés, à confirmer d'un clic. */
  prefill?: { key: string; number: string; date: string; amountHt: string | null };
}) {
  const [s, a, p] = useActionState(sansCoupure(recordCreditReceiptAction, { uneFois: true }), idle);
  const aSubmit = useKeptSubmit(s, a);
  const fid = prefill ? `${id}-${prefill.key}` : id;
  // Audit Achats 21/12 (4 tours) : un montant au-delà de ce qui reste demandé (500 au lieu de 5,00) gonflait « l'argent
  // récupéré » sans un mot. Il reste possible (un avoir peut couvrir plus), mais demande un second appui.
  const [over, setOver] = useState<string | null>(null);
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    const raw = norm(String(new FormData(e.currentTarget).get("amount") ?? ""));
    const big = /^\d{1,13}(\.\d{1,2})?$/.test(raw) && new D(remaining).gt(0) && new D(raw).gt(remaining);
    if (big && over !== raw) {
      e.preventDefault();
      setOver(raw);
      return;
    }
    setOver(null);
    aSubmit(e);
  };
  return (
    <form
      action={a}
      onSubmit={onSubmit}
      className="grid grid-cols-2 gap-2"
      data-credit-receipt={prefill ? "pennylane" : ""}
    >
      <input type="hidden" name="id" value={id} />
      {prefill && <input type="hidden" name="note" value="Lu dans Pennylane" />}
      <div className="col-span-2">
        <Label htmlFor={`cr-n-${fid}`}>N° de l&apos;avoir</Label>
        <Input
          id={`cr-n-${fid}`}
          name="number"
          required
          maxLength={60}
          className="h-10"
          autoComplete="off"
          defaultValue={prefill?.number}
        />
      </div>
      <div>
        <Label htmlFor={`cr-d-${fid}`}>Date</Label>
        <Input
          id={`cr-d-${fid}`}
          name="date"
          type="date"
          required
          min={minDate}
          max={parisToday()}
          defaultValue={prefill?.date ?? parisToday()}
          className="h-10"
        />
      </div>
      <div>
        <Label htmlFor={`cr-a-${fid}`}>Montant HT</Label>
        <Input
          id={`cr-a-${fid}`}
          name="amount"
          inputMode="decimal"
          required
          defaultValue={prefill ? (prefill.amountHt ? fr(prefill.amountHt) : "") : fr(remaining)}
          className="num h-10 text-right"
        />
      </div>
      {over && (
        <p className="col-span-2 text-xs text-warning" role="status" data-credit-over>
          {formatEUR(Money.of(over))} dépasse ce qui reste demandé ({formatEUR(Money.of(remaining))}). Vérifiez le
          montant de l&apos;avoir, puis appuyez à nouveau pour le noter.
        </p>
      )}
      <Button type="submit" size="sm" disabled={p} className="col-span-2 h-10">
        {over ? `Noter ${formatEUR(Money.of(over))}` : prefill ? "Noter cet avoir" : "Noter l'avoir"}
      </Button>
      {s.message && (
        <p className={`col-span-2 text-xs ${s.status === "error" ? "text-danger" : "text-success"}`} role="status">
          {s.message}
        </p>
      )}
    </form>
  );
}

/** Retirer un avoir noté par erreur (motif obligatoire, l'avoir reste visible barré dans l'historique). */
export function CancelReceiptForm({ receiptId }: { receiptId: string }) {
  const [s, a, p] = useActionState(sansCoupure(cancelCreditReceiptAction), idle);
  const aSubmit = useKeptSubmit(s, a);
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <button type="button" className="text-xs text-muted hover:text-danger" onClick={() => setOpen(true)}>
        Retirer
      </button>
    );
  return (
    <form action={a} onSubmit={aSubmit} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="receiptId" value={receiptId} />
      <Input name="reason" aria-label="Motif" placeholder="Motif" required minLength={3} className="h-8 w-44 text-xs" />
      <Button type="submit" variant="secondary" size="sm" disabled={p}>
        Retirer
      </Button>
      {s.status === "error" && (
        <span role="alert" className="text-xs text-danger">
          {s.message}
        </span>
      )}
    </form>
  );
}

/** Accepter l'avoir partiel comme solde : décision d'un responsable, avec un motif. */
export function WaiveRemainderForm({ id, remaining }: { id: string; remaining: string }) {
  const [s, a, p] = useActionState(sansCoupure(waiveCreditRemainderAction), idle);
  const aSubmit = useKeptSubmit(s, a);
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(true)}>
        Solder sans le reste ({remaining})
      </Button>
    );
  return (
    <form action={a} onSubmit={aSubmit} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <Input
        name="reason"
        aria-label="Pourquoi le reste n'est plus réclamé"
        placeholder="Pourquoi le reste n'est plus réclamé"
        required
        minLength={3}
        className="h-9 w-64 text-sm"
      />
      <Button type="submit" variant="secondary" size="sm" disabled={p}>
        Solder la demande
      </Button>
      <Button type="button" variant="ghost" size="sm" onClick={() => setOpen(false)}>
        Retour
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
