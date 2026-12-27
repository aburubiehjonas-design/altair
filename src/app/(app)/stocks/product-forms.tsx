"use client";
import { showToast } from "@/components/ui/toast";
import { deNom } from "@/lib/format/lieu";
import { ChevronDown } from "lucide-react";
import { PHONE_CARDS_TROIS } from "@/components/ui/phone-cards";
import { OpenedSince } from "@/components/ui/opened-since";
import { ChampsLus, ValeurLue } from "@/components/ui/champs-lus";
import { FamilySelect } from "@/components/ui/family-select";
import { startTransition, useActionState, useState } from "react";
import { useChanged } from "@/lib/react/use-changed";
import {
  cancelLossAction,
  recordLossAction,
  saveProductAction,
  saveSettingsAction,
  setProductFamilyAction,
  type ProductState,
} from "./product-actions";
import { Alert, Button, Input, Label, Select } from "@/components/ui/primitives";
import { ProductPicker } from "@/components/purchasing/product-picker";
import { Stepper } from "@/components/ui/stepper";
import { ALLERGENS } from "@/lib/recipes/allergens";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { useShownMessage } from "@/components/ui/shown-message";
import { PRODUCT_VAT_OPTIONS, vatOptionValue } from "@/lib/purchasing/product-vat";
import { CONTENT_UNITS, contentFromName, contentLabel, isMeasureUnit } from "@/lib/finance/stock";
import { unitChangeWarning } from "@/lib/purchasing/count-units";
import { compteOuvert } from "@/lib/web/compte-ouvert";
import { CLE_ENVOI, MESSAGE_COUPURE, sansCoupure, estMessageCoupure } from "@/lib/web/coupure-reseau";
import { PACK_UNIT } from "@/lib/purchasing/loss-units";
import { LOSS_QUEUE_KEY, addLoss } from "@/lib/purchasing/loss-queue";
import { readStored, writeStored } from "@/lib/react/use-stored";
import { useEnvoiGarde } from "@/lib/react/use-envoi-garde";

const idle: ProductState = { status: "idle", message: null };
const Result = ({ s }: { s: ProductState }) => (
  <div aria-live="polite">
    {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
  </div>
);

type Opt = { code: string; label: string };
export type ProductInitial = {
  id?: string;
  name: string;
  unit: string;
  category: string;
  family: string;
  storageZone: string;
  packLabel: string;
  packSize: string;
  netQuantity?: string;
  netUnit?: string;
  defaultSupplierId: string;
  supplierRef: string;
  vatRate?: string | null;
  barcode?: string;
  catalogPriceHt: string;
  allergens?: string[];
  allergenTraces?: string[];
  allergensVerified?: boolean;
};

export function ProductForm({
  initial,
  units,
  categories,
  suppliers,
  families,
  zones,
  unitLocked,
  openAllergens = false,
}: {
  initial: ProductInitial;
  units: readonly string[];
  categories: Opt[];
  suppliers: { id: string; name: string }[];
  families: string[];
  zones: string[];
  unitLocked: boolean;
  /** Venu de la matrice des allergènes : le bloc à cocher est ouvert (C03-266). */
  openAllergens?: boolean;
}) {
  const [s, a, p] = useActionState(sansCoupure(saveProductAction, { uneFois: true }), idle);
  const shown = useShownMessage(s);
  const [unit, setUnit] = useState(initial.unit);
  // Unité jamais figée (porteur, 14/12/2026) : un produit déjà utilisé change d'unité, ses nombres enregistrés restent les mêmes.
  const warning = unitLocked ? unitChangeWarning(initial.unit, unit) : null;
  const detected = contentFromName(initial.name, unit);
  // Envoi sans remise à zéro du formulaire : une erreur (code-barres, nom en double…) ne fait pas perdre la saisie.
  const onSubmit = (e: React.FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const fd = new FormData(e.currentTarget);
    startTransition(() => a(fd));
  };
  return (
    <form ref={shown} action={a} onSubmit={onSubmit} className="space-y-5">
      {initial.id && <input type="hidden" name="id" value={initial.id} />}
      {initial.id && <OpenedSince />}
      {initial.id && <ValeurLue name="uniteVue" valeur={initial.unit} reponse={s} />}
      {/* Prix, référence ou code-barres mis à jour tout seuls pendant la saisie : une case non touchée les garde (tour 63). */}
      {initial.id && (
        <ChampsLus
          reponse={s}
          valeurs={{
            name: initial.name,
            category: initial.category,
            family: initial.family,
            storageZone: initial.storageZone,
            packLabel: initial.packLabel,
            packSize: initial.packSize,
            defaultSupplierId: initial.defaultSupplierId,
            supplierRef: initial.supplierRef,
            barcode: initial.barcode,
            catalogPriceHt: initial.catalogPriceHt,
            vatRate: vatOptionValue(initial.vatRate),
          }}
        />
      )}
      <datalist id="p-zones">
        {zones.map((z) => (
          <option key={z} value={z} />
        ))}
      </datalist>
      <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-4">
        <div className="sm:col-span-2">
          <Label htmlFor="p-name" required>
            Nom
          </Label>
          <Input id="p-name" name="name" defaultValue={initial.name} required placeholder="Ex. Beurre doux AOP" />
        </div>
        <div>
          <Label htmlFor="p-unit" required>
            Unité de stock
          </Label>
          <Select
            id="p-unit"
            name="unit"
            value={unit}
            onChange={(e) => setUnit(e.target.value)}
            aria-describedby="p-unit-hint"
          >
            {(units.includes(unit) ? units : [unit, ...units]).map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </Select>
          <p
            id="p-unit-hint"
            className={`mt-1 text-xs ${warning ? "font-medium text-warning" : "text-muted"}`}
            data-unit-warning={warning ? "" : undefined}
          >
            {warning ??
              (unitLocked
                ? "Mauvaise unité ? Changez-la : les quantités ne bougent pas."
                : "Unité de comptage et de prix.")}
          </p>
        </div>
        <div>
          <Label htmlFor="p-cat" required>
            Catégorie
          </Label>
          <Select id="p-cat" name="category" defaultValue={initial.category}>
            {categories.map((c) => (
              <option key={c.code} value={c.code}>
                {c.label}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="p-family">Famille</Label>
          <FamilySelect id="p-family" families={families} defaultValue={initial.family} />
        </div>
        <div>
          <Label htmlFor="p-zone">Zone de stockage</Label>
          <Input
            id="p-zone"
            name="storageZone"
            list="p-zones"
            defaultValue={initial.storageZone}
            placeholder="Ex. Chambre froide"
          />
        </div>
        <div>
          <Label
            htmlFor="p-pack"
            aide="La façon dont le fournisseur vous le livre : carton de 6, sac de 25 kg, bidon de 5 L."
          >
            Conditionnement
          </Label>
          <Input id="p-pack" name="packLabel" defaultValue={initial.packLabel} placeholder="Ex. Colis, Carton" />
        </div>
        <div>
          <Label htmlFor="p-packsize">Contenance ({unit})</Label>
          <Input
            id="p-packsize"
            name="packSize"
            inputMode="decimal"
            defaultValue={initial.packSize}
            placeholder="Ex. 10"
          />
        </div>
        {!isMeasureUnit(unit) && (
          <div className="sm:col-span-2">
            <Label htmlFor="p-net">Volume ou poids d&apos;une {unit}</Label>
            <div className="flex items-center gap-2">
              <span className="shrink-0 text-sm text-muted">1 {unit} =</span>
              <Input
                id="p-net"
                name="netQuantity"
                inputMode="decimal"
                defaultValue={initial.netQuantity ?? ""}
                placeholder={detected ? detected.quantity.replace(".", ",") : "Ex. 75"}
                className="w-24"
                aria-describedby="p-net-hint"
              />
              <Select
                aria-label="Unité du volume ou du poids"
                name="netUnit"
                defaultValue={initial.netUnit || detected?.unit || "cl"}
                className="w-20"
              >
                {CONTENT_UNITS.map((u) => (
                  <option key={u} value={u}>
                    {u}
                  </option>
                ))}
              </Select>
            </div>
            <p id="p-net-hint" className="mt-1 text-xs text-muted">
              {detected && !initial.netQuantity ? `Lu dans le nom : ${contentLabel(unit, detected)}. ` : ""}Permet de
              doser ce produit en L, cl, ml, kg ou g dans les fiches techniques.
            </p>
          </div>
        )}
        <div className="sm:col-span-2">
          <Label htmlFor="p-sup">Fournisseur habituel</Label>
          <Select id="p-sup" name="defaultSupplierId" defaultValue={initial.defaultSupplierId}>
            <option value="">—</option>
            {suppliers.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="p-ref">Référence fournisseur</Label>
          <Input id="p-ref" name="supplierRef" defaultValue={initial.supplierRef} />
        </div>
        <div>
          <Label htmlFor="p-barcode">Code-barres (EAN)</Label>
          <Input
            id="p-barcode"
            name="barcode"
            inputMode="numeric"
            autoComplete="off"
            maxLength={20}
            defaultValue={initial.barcode ?? ""}
            placeholder="13 chiffres sous le code-barres"
          />
        </div>
        <div>
          <Label htmlFor="p-vat">TVA</Label>
          <Select id="p-vat" name="vatRate" defaultValue={vatOptionValue(initial.vatRate)} data-vat-select>
            <option value="">À choisir</option>
            {PRODUCT_VAT_OPTIONS.map((o) => (
              <option key={o.value} value={o.value}>
                {o.label}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label htmlFor="p-price">Prix catalogue HT / {unit}</Label>
          <Input
            id="p-price"
            name="catalogPriceHt"
            inputMode="decimal"
            defaultValue={initial.catalogPriceHt}
            placeholder="0,00"
            aria-describedby="p-price-hint"
          />
          <p id="p-price-hint" className="mt-1 text-xs text-muted">
            Utilisé tant qu&apos;aucune facture ne donne un prix réel.
          </p>
        </div>
      </div>
      <details
        id="allergenes"
        className="group/calc scroll-mt-20 rounded-xl border border-border bg-surface-2/60 px-4 py-1"
        open={openAllergens || !!(initial.allergens?.length || initial.allergenTraces?.length)}
      >
        <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm font-medium">
          <span>
            Allergènes{" "}
            <span className="font-normal text-muted">(repris automatiquement dans les fiches techniques)</span>
          </span>
          <ChevronDown
            aria-hidden
            className="h-4 w-4 shrink-0 text-muted transition-transform group-open/calc:rotate-180"
          />
        </summary>
        <AllergenPicker contains={initial.allergens ?? []} traces={initial.allergenTraces ?? []} />
        <input type="hidden" name="allergensVerifiedShown" value="1" />
        <label className="mt-3 flex items-start gap-2 text-sm">
          <input
            type="checkbox"
            name="allergensVerified"
            value="1"
            className="mt-0.5 h-5 w-5"
            defaultChecked={!!initial.allergensVerified}
          />
          <span>
            J&apos;ai vérifié les allergènes sur l&apos;étiquette ou la fiche technique du fournisseur.
            <span className="block text-xs text-muted">
              Sans cette vérification, un produit sans allergène coché est affiché « à vérifier » et la page publique
              invite le client à demander au personnel. Un changement de fournisseur principal remet le produit « à
              vérifier ».
            </span>
          </span>
        </label>
      </details>
      <Button type="submit" disabled={p}>
        {p ? "Enregistrement…" : initial.id ? "Enregistrer le produit" : "Créer le produit"}
      </Button>
      <Result s={s} />
    </form>
  );
}

export function SettingsForm({
  establishmentId,
  rows,
  compact,
}: {
  establishmentId: string;
  rows: {
    itemId: string;
    name: string;
    unit: string;
    family: string | null;
    minStock: string;
    targetStock: string;
    overstockDays?: string;
  }[];
  compact?: boolean;
}) {
  const withOverstock = !compact && rows.some((r) => r.overstockDays !== undefined);
  const [s, a, p] = useActionState(sansCoupure(saveSettingsAction), idle);
  const aSubmit = useKeptSubmit(s, a);
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-4">
      <input type="hidden" name="establishmentId" value={establishmentId} />
      <div className="overflow-x-auto">
        <table className={`w-full text-sm ${compact ? "" : PHONE_CARDS_TROIS}`}>
          <thead className="text-xs font-semibold text-muted">
            <tr>
              {!compact && <th className="py-2 text-left">Produit</th>}
              <th className="text-left">Stock minimum</th>
              <th className="text-left">Stock cible</th>
              {withOverstock && (
                <th
                  className="text-left"
                  title="Jours de couverture au-delà desquels une alerte de surstock est émise. Vide = réglage de l'établissement (Stocks › Rotation)."
                >
                  Surstock (jours)
                </th>
              )}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr key={r.itemId} className="border-t border-border/70">
                {!compact && (
                  <td className="py-2 pr-3 max-md:font-medium">
                    {r.name}
                    {/* Au téléphone, l'unité est dite une fois ici et non sous chaque case (C03-175). */}
                    <span className="ml-2 text-xs text-muted md:hidden">en {r.unit}</span>
                    {r.family && <span className="ml-2 text-xs text-muted">{r.family}</span>}
                  </td>
                )}
                <td className="py-2 pr-3" data-label="Stock minimum">
                  <div className="flex flex-wrap items-center gap-x-2">
                    {/* Ce qui était affiché : seules les lignes changées partent (tour 62). */}
                    <input
                      type="hidden"
                      name={`was:${r.itemId}`}
                      value={JSON.stringify([r.unit, r.minStock, r.targetStock, r.overstockDays ?? ""])}
                    />
                    <Input
                      aria-label={`Stock minimum ${r.name}`}
                      name={`min:${r.itemId}`}
                      defaultValue={r.minStock}
                      inputMode="decimal"
                      className="h-8 w-24 text-right"
                      placeholder="—"
                    />
                    <span className={`text-xs text-muted ${compact ? "" : "max-md:hidden"}`}>{r.unit}</span>
                  </div>
                </td>
                <td className="py-2" data-label="Stock cible">
                  <div className="flex flex-wrap items-center gap-x-2">
                    <Input
                      aria-label={`Stock cible ${r.name}`}
                      name={`target:${r.itemId}`}
                      defaultValue={r.targetStock}
                      inputMode="decimal"
                      className="h-8 w-24 text-right"
                      placeholder="—"
                    />
                    <span className={`text-xs text-muted ${compact ? "" : "max-md:hidden"}`}>{r.unit}</span>
                  </div>
                </td>
                {withOverstock && (
                  <td className="py-2 pl-3" data-label="Surstock (jours)">
                    <Input
                      aria-label={`Surstock ${r.name}`}
                      name={`overstock:${r.itemId}`}
                      defaultValue={r.overstockDays ?? ""}
                      inputMode="numeric"
                      className="h-8 w-20 text-right"
                      placeholder="—"
                    />
                  </td>
                )}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <Button type="submit" size="sm" disabled={p}>
        {p ? "Enregistrement…" : "Enregistrer les seuils"}
      </Button>
      <Result s={s} />
    </form>
  );
}

const COMPATIBLE: Record<string, string[]> = { kg: ["kg", "g"], g: ["g", "kg"], L: ["L", "cl"], cl: ["cl", "L"] };

const sendLoss = sansCoupure(recordLossAction, { uneFois: true, attente: () => 20_000 });
/** Perte gardée sur l'appareil ; stockage plein ou refusé : `prev`, la saisie reste à l'écran. */
function keepLoss(prev: ProductState, f: FormData, label: string, tried: boolean): ProductState {
  const kept = f.get(CLE_ENVOI);
  const next = addLoss(readStored(LOSS_QUEUE_KEY), {
    key: typeof kept === "string" ? kept : crypto.randomUUID(),
    label,
    fields: [...f.entries()].filter((x): x is [string, string] => typeof x[1] === "string"),
    account: compteOuvert() ?? undefined,
    ...(tried ? { triedAt: Date.now() } : {}),
  });
  if (next) writeStored(LOSS_QUEUE_KEY, next);
  return next && readStored(LOSS_QUEUE_KEY) === next
    ? {
        status: "success",
        message: `${tried ? "Envoi impossible" : "Pas de réseau"} : perte gardée sur cet appareil, elle partira toute seule.`,
      }
    : { ...prev, status: "error", message: MESSAGE_COUPURE };
}

export function LossForm({
  establishments,
  items,
  reasons,
  defaults,
}: {
  establishments: { id: string; name: string }[];
  /** Unités proposées (AC-16) : unité de stock, contenance (cl, g…) et colis. */
  items: { id: string; name: string; unit: string; units?: { value: string; label: string }[] }[];
  reasons: readonly Opt[];
  defaults: { establishmentId: string; lossDate: string; itemId?: string; reason?: string; quantity?: string };
}) {
  const [itemId, setItemId] = useState(defaults.itemId ?? "");
  const label = (f: FormData) =>
    `${items.find((i) => i.id === f.get("itemId"))?.name ?? "Produit"} · ${String(f.get("quantity"))} ${String(f.get("unit"))}`;
  const [s, a, p] = useEnvoiGarde(async (prev: ProductState, f: FormData): Promise<ProductState> => {
    // Hors ligne : rien ne part, la perte attend sur l'appareil (KeptLosses l'envoie).
    if (!navigator.onLine) return keepLoss(prev, f, label(f), false);
    const r = await sendLoss(prev, f);
    return r.status === "error" && estMessageCoupure(r.message) ? keepLoss(r, f, label(f), true) : r;
  }, idle);
  const aSubmit = useKeptSubmit(s, a, { offline: true });
  const [qty, setQty] = useState(defaults.quantity ?? "");
  if (useChanged(s) && s.status === "success") {
    setQty("");
  }
  const item = items.find((i) => i.id === itemId);
  const units = item ? (item.units ?? (COMPATIBLE[item.unit] ?? [item.unit]).map((u) => ({ value: u, label: u }))) : [];
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2">
        {establishments.length > 1 ? (
          <div>
            <Label htmlFor="l-est" required>
              Établissement
            </Label>
            <Select id="l-est" name="establishmentId" defaultValue={defaults.establishmentId}>
              {establishments.map((e) => (
                <option key={e.id} value={e.id}>
                  {e.name}
                </option>
              ))}
            </Select>
          </div>
        ) : (
          <input type="hidden" name="establishmentId" value={defaults.establishmentId} />
        )}
        <div>
          <Label htmlFor="l-date" required>
            Date
          </Label>
          <Input id="l-date" type="date" name="lossDate" defaultValue={defaults.lossDate} required />
        </div>
      </div>
      <div>
        <Label htmlFor="l-item" required>
          Produit
        </Label>
        <ProductPicker
          id="l-item"
          items={items.map((i) => ({ id: i.id, name: i.name }))}
          value={itemId}
          onChange={setItemId}
          initial={defaults.itemId}
          required
        />
      </div>
      <div className="grid grid-cols-[1fr_6rem] items-end gap-3">
        <div>
          <Label htmlFor="l-qty" required>
            Quantité perdue
          </Label>
          <Stepper id="l-qty" name="quantity" label="Quantité perdue" value={qty} onChange={setQty} />
        </div>
        <div>
          <Label htmlFor="l-unit" required>
            Unité
          </Label>
          <input type="hidden" name="colisLu" value={units.find((u) => u.value === PACK_UNIT)?.label ?? ""} />
          <Select id="l-unit" name="unit" key={itemId} defaultValue={item?.unit}>
            {units.map((u) => (
              <option key={u.value} value={u.value}>
                {u.label}
              </option>
            ))}
          </Select>
        </div>
      </div>
      <div>
        <Label htmlFor="l-reason" required>
          Motif
        </Label>
        <Select id="l-reason" name="reason" defaultValue={defaults.reason}>
          {reasons.map((r) => (
            <option key={r.code} value={r.code}>
              {r.label}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor="l-comment">Commentaire</Label>
        <Input id="l-comment" name="comment" placeholder="Facultatif" />
      </div>
      {!items.length && (
        <p className="text-xs text-muted">
          Créez d&apos;abord un produit dans Stock : il pourra ensuite être choisi ici.
        </p>
      )}
      <Button type="submit" size="sm" disabled={p || !items.length}>
        {p ? "Enregistrement…" : "Déclarer la perte"}
      </Button>
      <Result s={s} />
    </form>
  );
}

/** La ligne perd son formulaire une fois annulée : la confirmation s'affiche en bas de l'écran, sinon personne ne la lisait. */
const cancelLossAloud: typeof cancelLossAction = (prev, f) =>
  cancelLossAction(prev, f).then((r) => {
    if (r.status === "success" && r.message) showToast(r.message, "ok", 9000);
    return r;
  });

export function CancelLossForm({ id, name }: { id: string; name: string }) {
  const [s, a, p] = useActionState(sansCoupure(cancelLossAloud), idle);
  const aSubmit = useKeptSubmit(s, a);
  const [open, setOpen] = useState(false);
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="min-h-11 px-1 text-xs text-muted hover:text-danger lg:min-h-0"
      >
        Annuler<span className="sr-only"> la perte {deNom(name)}</span>
      </button>
    );
  return (
    <form action={a} onSubmit={aSubmit} className="flex flex-wrap items-center gap-2">
      <input type="hidden" name="id" value={id} />
      <Input
        name="reason"
        aria-label={`Motif d'annulation de la perte ${deNom(name)}`}
        autoFocus
        placeholder="Motif"
        className="h-8 w-36 text-xs"
        required
        minLength={3}
      />
      <Button type="submit" variant="secondary" size="sm" disabled={p}>
        Confirmer
      </Button>
      {s.status === "error" && (
        <span role="alert" className="text-xs text-danger">
          {s.message}
        </span>
      )}
    </form>
  );
}

/** Cases « contient » / « traces » des 14 allergènes (champs allergens et allergenTraces). */
function AllergenPicker({ contains, traces }: { contains: string[]; traces: string[] }) {
  const [c, setC] = useState(contains);
  const [t, setT] = useState(traces);
  return (
    <div className="mt-3 grid gap-x-6 gap-y-1 sm:grid-cols-2">
      {ALLERGENS.map((a) => (
        <div
          key={a.code}
          className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-border/50 py-1.5 text-sm"
        >
          <span title={a.hint}>{a.label}</span>
          <span className="flex items-center gap-4 text-xs text-muted">
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                name="allergens"
                value={a.code}
                className="h-5 w-5"
                checked={c.includes(a.code)}
                onChange={(e) => {
                  setC((x) => (e.target.checked ? [...x, a.code] : x.filter((y) => y !== a.code)));
                  if (e.target.checked) setT((x) => x.filter((y) => y !== a.code));
                }}
                aria-label={`${a.label} : contient`}
              />
              contient
            </label>
            <label className="flex items-center gap-1.5">
              <input
                type="checkbox"
                name="allergenTraces"
                value={a.code}
                className="h-5 w-5"
                checked={t.includes(a.code)}
                disabled={c.includes(a.code)}
                onChange={(e) => setT((x) => (e.target.checked ? [...x, a.code] : x.filter((y) => y !== a.code)))}
                aria-label={`${a.label} : traces`}
              />
              traces
            </label>
          </span>
        </div>
      ))}
    </div>
  );
}

/** Famille du produit en un geste (v0.229) : liste des familles existantes, « Nouvelle famille… » ouvre un champ. Enregistré au choix. */
export function FamilyPicker({
  itemId,
  family,
  families,
}: {
  itemId: string;
  family: string | null;
  families: string[];
}) {
  const [s, act, pending] = useActionState(sansCoupure(setProductFamilyAction), {
    status: "idle",
    message: null,
  } as ProductState);
  const [value, setValue] = useState(family ?? "");
  const list = [...new Set([...families, ...(family ? [family] : [])])].sort((a, b) => a.localeCompare(b, "fr"));
  const send = (fd: FormData) => startTransition(() => act(fd));
  return (
    <form action={send} className="space-y-2" data-family-picker>
      <input type="hidden" name="id" value={itemId} />
      <Label htmlFor="fam-pick">Famille</Label>
      <Select
        id="fam-pick"
        name="family"
        value={value}
        disabled={pending}
        onChange={(e) => {
          setValue(e.target.value);
          if (e.target.value !== "__new__") {
            const fd = new FormData(e.currentTarget.form!);
            fd.set("family", e.target.value);
            send(fd);
          }
        }}
      >
        <option value="">Sans famille</option>
        {list.map((f) => (
          <option key={f} value={f}>
            {f}
          </option>
        ))}
        <option value="__new__">Nouvelle famille…</option>
      </Select>
      {value === "__new__" && (
        <div className="flex gap-2">
          <Input
            name="newFamily"
            maxLength={60}
            autoFocus
            placeholder="Ex. Poissons"
            aria-label="Nom de la nouvelle famille"
          />
          <Button type="submit" size="sm" disabled={pending}>
            OK
          </Button>
        </div>
      )}
      {s.message && (
        <p role="status" className={s.status === "error" ? "text-xs text-danger" : "text-xs text-success"}>
          {s.message}
        </p>
      )}
    </form>
  );
}
