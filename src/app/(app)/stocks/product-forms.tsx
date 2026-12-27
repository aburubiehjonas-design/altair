"use client";
import { startTransition, useActionState, useState } from "react";
import { ChampsLus, ValeurLue } from "@/components/ui/champs-lus";
import { OpenedSince } from "@/components/ui/opened-since";
import { Button } from "@/components/ui/primitives";
import { useShownMessage } from "@/components/ui/shown-message";
import { isMeasureUnit } from "@/lib/finance/stock";
import { unitChangeWarning } from "@/lib/purchasing/count-units";
import { vatOptionValue } from "@/lib/purchasing/product-vat";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { idle, Result, type Opt } from "./form-result";
import { saveProductAction } from "./product-actions";
import {
  AllergenFields,
  IdentityFields,
  NetContentField,
  PurchaseFields,
  type ProductInitial,
} from "./product-form-parts";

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
        <IdentityFields
          initial={initial}
          units={units}
          categories={categories}
          families={families}
          unit={unit}
          setUnit={setUnit}
          warning={warning}
          unitLocked={unitLocked}
        />
        {!isMeasureUnit(unit) && <NetContentField initial={initial} unit={unit} />}
        <PurchaseFields initial={initial} suppliers={suppliers} unit={unit} />
      </div>
      <AllergenFields initial={initial} open={openAllergens} />
      <Button type="submit" disabled={p}>
        {p ? "Enregistrement…" : initial.id ? "Enregistrer le produit" : "Créer le produit"}
      </Button>
      <Result s={s} />
    </form>
  );
}
