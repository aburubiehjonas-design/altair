"use client";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { useEffect, useRef, useState } from "react";
import { Input, Label, Select } from "@/components/ui/primitives";
import { D, formatEUR, formatQuantity, Money } from "@/lib/finance";
import { packCountFromName } from "@/lib/purchasing/pack-count";

export type OfferMode = "unite" | "colis" | "autre";
export interface OfferFieldsInitial {
  supplierId: string;
  supplierRef: string;
  label: string;
  packLabel: string;
  priceHt: string;
  contentQuantity: string;
  contentUnit: string;
  priceDate: string;
  mode: OfferMode;
  packCount: string;
}

const num = (v: string) => {
  const t = typedNumber(v, "");
  return /^\d+(\.\d+)?$/.test(t) ? new D(t) : null;
};

/**
 * Champs d'une offre fournisseur sur la fiche produit (v0.417, demande du porteur) : le prix est-il à l'unité ou au colis, et combien
 * d'unités par colis (x20, x6…). Le prix du colis affiché est celui du panier et du bon de commande : prix unitaire × colis.
 */
export function OfferFields({
  prefix,
  unit,
  units,
  suppliers,
  itemName,
  initial,
}: {
  prefix: string;
  unit: string;
  units: readonly string[];
  suppliers: { id: string; name: string }[];
  itemName: string;
  initial: OfferFieldsInitial;
}) {
  const id = (k: string) => `of-${prefix}-${k}`;
  const [mode, setMode] = useState<OfferMode>(initial.mode);
  const [price, setPrice] = useState(initial.priceHt);
  const [pack, setPack] = useState(initial.packCount);
  const [label, setLabel] = useState(initial.label);
  // Offre ajoutée : ces champs suivis par React gardaient l'ancienne saisie, les autres se vidaient (audit 360°, C11-089).
  // Une offre existante garde ce qui vient d'être enregistré.
  const cadre = useRef<HTMLDivElement>(null);
  const nouvelle = !initial.supplierId;
  useEffect(() => {
    const form = nouvelle ? cadre.current?.closest("form") : null;
    if (!form) return;
    const vider = () => {
      setMode("unite");
      setPrice("");
      setPack("");
      setLabel("");
    };
    form.addEventListener("reset", vider);
    return () => form.removeEventListener("reset", vider);
  }, [nouvelle]);
  const guess = packCountFromName(label, itemName);
  const p = num(price),
    n = num(pack);
  const unitWord = unit === "pièce" ? "pièce" : unit;
  let preview: string | null = null;
  if (p && n && n.gt(0) && mode !== "autre") {
    preview =
      mode === "unite"
        ? `Prix du colis : ${formatQuantity(n.toString())} × ${formatEUR(Money.of(p))} = ${formatEUR(Money.of(p.times(n)).round())} HT`
        : `Prix du colis : ${formatEUR(Money.of(p))} HT, soit ${formatEUR(Money.of(p.div(n)).round())} par ${unitWord}`;
  }
  return (
    <div ref={cadre} className="space-y-3">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <Label htmlFor={id("sup")} required>
            Fournisseur
          </Label>
          <Select id={id("sup")} name="supplierId" required defaultValue={initial.supplierId}>
            {!initial.supplierId && (
              <option value="" disabled>
                Choisir…
              </option>
            )}
            {suppliers.map((x) => (
              <option key={x.id} value={x.id}>
                {x.name}
              </option>
            ))}
          </Select>
        </div>
        <div>
          <Label
            htmlFor={id("ref")}
            aide="Le code du produit dans le catalogue du fournisseur. Il est écrit sur ses factures et ses bons de livraison."
          >
            Référence fournisseur
          </Label>
          <Input id={id("ref")} name="supplierRef" defaultValue={initial.supplierRef} maxLength={60} />
        </div>
        <div>
          <Label
            htmlFor={id("label")}
            aide="Le nom du produit tel que le fournisseur l'écrit. Utile pour le retrouver sur ses factures."
          >
            Libellé chez le fournisseur
          </Label>
          <Input
            id={id("label")}
            name="label"
            value={label}
            onChange={(e) => setLabel(e.target.value)}
            maxLength={120}
          />
        </div>
        <div>
          <Label htmlFor={id("date")}>Date du prix</Label>
          <Input id={id("date")} name="priceDate" type="date" defaultValue={initial.priceDate} />
        </div>
      </div>
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <Label htmlFor={id("price")} required>
            Prix HT (€)
          </Label>
          <Input
            id={id("price")}
            name="priceHt"
            inputMode="decimal"
            required
            value={price}
            onChange={(e) => setPrice(e.target.value)}
          />
        </div>
        <div>
          <Label htmlFor={id("mode")} required>
            Ce prix est
          </Label>
          <Select
            id={id("mode")}
            name="priceMode"
            value={mode}
            onChange={(e) => setMode(e.target.value as OfferMode)}
            data-offer-mode
          >
            <option value="unite">à l&apos;unité (1 {unitWord})</option>
            <option value="colis">au colis entier</option>
            <option value="autre">pour une autre quantité</option>
          </Select>
        </div>
        <div>
          <Label
            htmlFor={id("pack")}
            required={mode === "colis"}
            aide="Combien il y a de produits dans un colis. Un carton de 6 bouteilles : écrivez 6."
          >
            Conditionnement (unités par colis)
          </Label>
          <Input
            id={id("pack")}
            name="packCount"
            inputMode="decimal"
            value={pack}
            onChange={(e) => setPack(e.target.value)}
            placeholder={guess ? `ex. ${guess}` : "ex. 20"}
            data-offer-pack
          />
          {!pack && guess && (
            <button
              type="button"
              className="mt-1 text-xs font-medium text-accent hover:underline"
              onClick={() => setPack(String(guess))}
            >
              Mettre x{guess} (lu dans le nom)
            </button>
          )}
        </div>
        <div>
          <Label htmlFor={id("packlabel")}>Nom du colis</Label>
          <Input
            id={id("packlabel")}
            name="packLabel"
            defaultValue={initial.packLabel}
            maxLength={60}
            placeholder="ex. Colis, Pack, Caisse"
          />
        </div>
      </div>
      {mode === "autre" ? (
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <div>
            <Label htmlFor={id("qty")} required>
              Le prix vaut pour
            </Label>
            <Input
              id={id("qty")}
              name="contentQuantity"
              inputMode="decimal"
              required
              defaultValue={initial.contentQuantity}
            />
          </div>
          <div>
            <Label htmlFor={id("unit")} required>
              Unité
            </Label>
            <Select id={id("unit")} name="contentUnit" defaultValue={initial.contentUnit || unit}>
              {units.map((u) => (
                <option key={u} value={u}>
                  {u}
                </option>
              ))}
            </Select>
          </div>
        </div>
      ) : (
        <>
          <input type="hidden" name="contentQuantity" value={mode === "colis" && n ? n.toString() : "1"} />
          <input type="hidden" name="contentUnit" value={unit} />
        </>
      )}
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <div>
          <Label
            htmlFor={id("kind")}
            aide="Pour vous souvenir d'où vient ce prix : tarif normal, promotion ou prix négocié."
          >
            Type de prix
          </Label>
          <Select id={id("kind")} name="priceKind" defaultValue="">
            <option value="">Non précisée</option>
            <option value="tarif">Tarif</option>
            <option value="promotion">Promotion</option>
            <option value="negocie">Prix négocié</option>
            <option value="correction">Correction</option>
          </Select>
        </div>
        <div className="sm:col-span-1 lg:col-span-3">
          <Label htmlFor={id("reason")}>Motif du changement</Label>
          <Input id={id("reason")} name="priceReason" maxLength={200} placeholder="ex. hausse tarif janvier" />
        </div>
      </div>
      <p className="text-meta text-muted" data-offer-preview>
        {preview ?? (n ? "" : `Sans conditionnement, le produit se commande à l'unité (${unitWord}).`)}
        {preview && <> · c&apos;est ce prix qui part dans le panier et le bon de commande.</>}
      </p>
    </div>
  );
}
