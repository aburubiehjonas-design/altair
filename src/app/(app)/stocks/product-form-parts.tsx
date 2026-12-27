"use client";
import { useState } from "react";
import { useChanged } from "@/lib/react/use-changed";
import { ChevronDown } from "lucide-react";
import { FamilySelect } from "@/components/ui/family-select";
import { Input, Label, Select } from "@/components/ui/primitives";
import { CONTENT_UNITS, contentFromName, contentLabel } from "@/lib/finance/stock";
import { PRODUCT_VAT_OPTIONS, vatOptionValue } from "@/lib/purchasing/product-vat";
import { ALLERGENS } from "@/lib/recipes/allergens";
import type { Opt } from "./form-result";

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

/** Nom, unité, rangement et conditionnement. */
export function IdentityFields({
  initial,
  units,
  categories,
  families,
  unit,
  setUnit,
  warning,
  unitLocked,
}: {
  initial: ProductInitial;
  units: readonly string[];
  categories: Opt[];
  families: string[];
  unit: string;
  setUnit: (unit: string) => void;
  /** Ce que change une nouvelle unité pour un produit déjà utilisé. */
  warning: string | null;
  unitLocked: boolean;
}) {
  return (
    <>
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
    </>
  );
}

/** Volume ou poids d'une pièce, pour doser le produit dans les fiches techniques. */
export function NetContentField({ initial, unit }: { initial: ProductInitial; unit: string }) {
  const detected = contentFromName(initial.name, unit);
  return (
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
        {detected && !initial.netQuantity ? `Lu dans le nom : ${contentLabel(unit, detected)}. ` : ""}Permet de doser ce
        produit en L, cl, ml, kg ou g dans les fiches techniques.
      </p>
    </div>
  );
}

/** Fournisseur habituel, référence, code-barres, TVA et prix catalogue. */
export function PurchaseFields({
  initial,
  suppliers,
  unit,
}: {
  initial: ProductInitial;
  suppliers: { id: string; name: string }[];
  unit: string;
}) {
  return (
    <>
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
    </>
  );
}

/** Allergènes du produit et case « J'ai vérifié ». */
export function AllergenFields({ initial, open }: { initial: ProductInitial; open: boolean }) {
  // Nouveau fournisseur : l'enregistrement remet les allergènes « à vérifier ». Restée cochée, la case les déclarait vérifiés
  // à l'enregistrement suivant, sans que personne n'ait relu l'étiquette (C12-280).
  const saved = !!initial.allergensVerified;
  const [verified, setVerified] = useState(saved);
  if (useChanged(saved)) setVerified(saved);
  return (
    <details
      id="allergenes"
      className="group/calc scroll-mt-20 rounded-xl border border-border bg-surface-2/60 px-4 py-1"
      open={open || !!(initial.allergens?.length || initial.allergenTraces?.length)}
    >
      <summary className="flex min-h-11 cursor-pointer items-center justify-between gap-3 text-sm font-medium">
        <span>
          Allergènes <span className="font-normal text-muted">(repris automatiquement dans les fiches techniques)</span>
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
          checked={verified}
            onChange={(e) => setVerified(e.target.checked)}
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
