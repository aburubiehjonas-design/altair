"use client";
import { OpenedSince } from "@/components/ui/opened-since";
import { WEEKDAYS } from "@/lib/purchasing/order-day";
import { useActionState, useEffect, useRef, useState } from "react";
import { createSupplierAction, updateSupplierAction, type ActionState } from "../achats/actions";
import { Alert, Button, Input, Label, Select } from "@/components/ui/primitives";
import { EXPENSE_CATEGORIES } from "@/lib/finance/operating-result";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { ChampsLus } from "@/components/ui/champs-lus";
import { SiretLookup, SupplierLookup } from "./supplier-lookup";
import { AddressField } from "../equipe/address-field";
import { lookupSupplierAddressAction } from "./actions";
import { FamilyPicker } from "./family-picker";
import { FRANCO_UNITS, FRANCO_UNIT_LABELS } from "@/lib/purchasing/franco";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { frNum, frPct } from "@/lib/ui/quantity-input";

type Values = Partial<
  Record<
    | "name"
    | "siret"
    | "vatNumber"
    | "contactName"
    | "email"
    | "orderEmail"
    | "customerRef"
    | "family"
    | "orderNote"
    | "phone"
    | "addressLine"
    | "postalCode"
    | "city"
    | "defaultCategory"
    | "notes"
    | "minOrderHt"
    | "minOrderQuantity"
    | "minOrderUnit"
    | "orderCutoff"
    | "deliveryFeeMode"
    | "deliveryFeeFixed"
    | "deliveryFeePercent",
    string | null
  >
> & {
  paymentTermsDays?: number | null;
  leadTimeDays?: number | null;
  deliveryFeeTiers?: { from: string; fee: string }[] | null;
  deliveryDays?: number[] | null;
};

const money = (v: string | null | undefined) => (v ? frNum(v) : "");
const pct = (v: string | null | undefined) => (v ? frPct(v) : "");

function OrderConditions({ supplier }: { supplier?: Values }) {
  const [mode, setMode] = useState(supplier?.deliveryFeeMode ?? "none");
  // Après un enregistrement réussi, le formulaire est remis à zéro : la liste déroulante (contrôlée) doit garder le mode choisi.
  const modeRef = useRef(mode);
  useEffect(() => {
    modeRef.current = mode;
  }, [mode]);
  useEffect(() => {
    const form = (document.getElementById("s-feemode") as HTMLSelectElement | null)?.form;
    if (!form) return;
    const onReset = () =>
      setTimeout(() => {
        const el = document.getElementById("s-feemode") as HTMLSelectElement | null;
        if (el) el.value = modeRef.current;
      }, 0);
    form.addEventListener("reset", onReset);
    return () => form.removeEventListener("reset", onReset);
  }, []);
  const [tiers, setTiers] = useState<{ from: string; fee: string }[]>(() =>
    supplier?.deliveryFeeTiers?.length
      ? supplier.deliveryFeeTiers.map((t) => ({ from: money(t.from), fee: money(t.fee) }))
      : [{ from: "0", fee: "" }],
  );
  return (
    <fieldset className="space-y-3 rounded-lg border border-border p-4 col-span-2">
      <legend className="px-1 text-sm font-semibold">Conditions de commande</legend>
      <div className="grid grid-cols-2 items-end gap-4">
        {/* Franco en euros HT, en bouteilles ou en litres (v0.429) : vérifié au panier dans cette unité. */}
        <div className="col-span-2 sm:col-span-1">
          <Label
            htmlFor="s-min"
            aide="Le montant ou la quantité à atteindre pour être livré, ou livré sans frais. Le panier vous dit ce qu'il manque."
          >
            Franco (minimum de commande)
          </Label>
          <div className="flex gap-2">
            <Input
              id="s-min"
              name="minOrderHt"
              inputMode="decimal"
              className="min-w-0 flex-1"
              defaultValue={supplier?.minOrderUnit ? money(supplier?.minOrderQuantity) : money(supplier?.minOrderHt)}
              placeholder="Ex. 200"
            />
            <Select
              name="minOrderUnit"
              aria-label="Unité du franco"
              className="w-36"
              defaultValue={supplier?.minOrderUnit ?? "eur"}
            >
              {FRANCO_UNITS.map((u) => (
                <option key={u} value={u}>
                  {FRANCO_UNIT_LABELS[u]}
                </option>
              ))}
            </Select>
          </div>
        </div>
        <div>
          <Label
            htmlFor="s-cutoff"
            aide="L'heure avant laquelle il faut commander pour être livré au prochain passage."
          >
            Heure limite
          </Label>
          <Input id="s-cutoff" name="orderCutoff" type="time" defaultValue={supplier?.orderCutoff ?? ""} />
        </div>
        <div>
          <Label
            htmlFor="s-lead"
            aide="Le nombre de jours entre votre commande et la livraison. 0 : livré le jour même. 1 : livré le lendemain."
          >
            Livraison sous (jours)
          </Label>
          <Input
            id="s-lead"
            name="leadTimeDays"
            inputMode="numeric"
            defaultValue={supplier?.leadTimeDays ?? ""}
            placeholder="Ex. 1"
          />
        </div>
        <div className="col-span-2 sm:col-span-1">
          <Label
            htmlFor="s-ordernote"
            aide="Une consigne que vous voulez revoir au moment de commander chez ce fournisseur."
          >
            Cas particulier
          </Label>
          <Input
            id="s-ordernote"
            name="orderNote"
            maxLength={300}
            defaultValue={supplier?.orderNote ?? ""}
            placeholder="Ex. commande le dimanche pour le lundi"
          />
        </div>
      </div>
      <div>
        <p className="mb-1.5 text-meta font-medium text-fg">Jours de livraison</p>
        <div className="flex flex-wrap gap-2" role="group" aria-label="Jours de livraison">
          {WEEKDAYS.map((d) => (
            <label
              key={d.n}
              className="flex h-11 cursor-pointer items-center gap-2 rounded-btn border border-border px-3 text-sm text-fg hover:border-border-strong has-[:checked]:border-accent has-[:checked]:bg-accent-soft lg:h-9"
            >
              <input
                type="checkbox"
                name="deliveryDays"
                value={d.n}
                defaultChecked={supplier?.deliveryDays?.includes(d.n) ?? false}
              />
              {d.short}
            </label>
          ))}
        </div>
        <p className="mt-1.5 text-xs leading-relaxed text-muted">
          Avec l&apos;heure limite et le délai, ALTAIR propose la prochaine livraison possible à chaque commande. Aucun
          jour coché = livre tous les jours.
        </p>
      </div>
      <div className="grid items-end gap-4 sm:grid-cols-2">
        <div>
          <Label htmlFor="s-feemode">Frais de livraison</Label>
          <Select id="s-feemode" name="deliveryFeeMode" value={mode} onChange={(e) => setMode(e.target.value)}>
            <option value="none">Aucun</option>
            <option value="fixed">Montant fixe</option>
            <option value="tiers">Par paliers</option>
            <option value="percent">Pourcentage de la commande</option>
          </Select>
        </div>
        {mode === "fixed" && (
          <div>
            <Label htmlFor="s-feefixed">Montant HT (€)</Label>
            <Input
              id="s-feefixed"
              name="deliveryFeeFixed"
              inputMode="decimal"
              defaultValue={money(supplier?.deliveryFeeFixed)}
            />
          </div>
        )}
        {mode === "percent" && (
          <div>
            <Label htmlFor="s-feepct">Pourcentage (%)</Label>
            <Input
              id="s-feepct"
              name="deliveryFeePercent"
              inputMode="decimal"
              defaultValue={pct(supplier?.deliveryFeePercent)}
              placeholder="Ex. 3,5"
            />
          </div>
        )}
      </div>
      {mode === "tiers" && (
        <div className="space-y-2">
          <p className="text-xs text-muted">
            À partir d&apos;un montant HT de commande (inclus), les frais deviennent… Sous le premier seuil, pas de
            frais.
          </p>
          {tiers.map((t, i) => (
            <div key={i} className="flex flex-wrap items-center gap-2 text-sm">
              <span className="text-muted">À partir de</span>
              <Input
                aria-label={`Seuil palier ${i + 1}`}
                name="tierFrom"
                value={t.from}
                onChange={(e) => setTiers((ts) => ts.map((x, j) => (j === i ? { ...x, from: e.target.value } : x)))}
                inputMode="decimal"
                className="h-8 w-24 text-right"
              />
              <span className="text-muted">€ HT : frais de</span>
              <Input
                aria-label={`Frais palier ${i + 1}`}
                name="tierFee"
                value={t.fee}
                onChange={(e) => setTiers((ts) => ts.map((x, j) => (j === i ? { ...x, fee: e.target.value } : x)))}
                inputMode="decimal"
                className="h-8 w-24 text-right"
              />
              <span className="text-muted">€ HT</span>
              {tiers.length > 1 && (
                <button
                  type="button"
                  onClick={() => setTiers((ts) => ts.filter((_, j) => j !== i))}
                  className="text-xs text-muted hover:text-danger"
                >
                  Retirer
                </button>
              )}
            </div>
          ))}
          <Button
            type="button"
            variant="secondary"
            size="sm"
            onClick={() => setTiers((ts) => [...ts, { from: "", fee: "" }])}
          >
            Ajouter un palier
          </Button>
        </div>
      )}
    </fieldset>
  );
}

/** Cases difficiles : où trouver l'information. */
const AIDES: Partial<Record<keyof Values, string>> = {
  paymentTermsDays: "Le nombre de jours que vous avez pour payer. Il est écrit en bas de ses factures.",
  orderEmail: "L'adresse où partent vos bons de commande. Vide : l'e-mail de la fiche est utilisé.",
  vatNumber: "FR suivi de 11 chiffres pour une société française. Il est sur ses factures.",
};
/** Cases texte qu'un autre écran peut changer pendant que la fiche est ouverte (planning de commande, familles, Pennylane). */
const CHAMPS_FUSIONNES = [
  "name",
  "siret",
  "vatNumber",
  "contactName",
  "email",
  "orderEmail",
  "customerRef",
  "family",
  "orderNote",
  "phone",
  "addressLine",
  "postalCode",
  "city",
  "notes",
  "orderCutoff",
] as const;
const PAIRED = new Set<keyof Values>(["contactName", "phone", "postalCode", "city"]);

export function SupplierForm({ supplier, families }: { supplier?: Values & { id: string }; families: string[] }) {
  const [s, a, p] = useActionState<ActionState, FormData>(
    sansCoupure(supplier ? updateSupplierAction : createSupplierAction, { uneFois: true }),
    {
      status: "idle",
      message: null,
      fieldErrors: {},
    },
  );
  const aSubmit = useKeptSubmit(s, a);
  const v = (k: keyof Values) => (supplier?.[k] ?? "") as string;
  const fe = s.fieldErrors;
  const field = (k: keyof Values, label: string, props: Record<string, unknown> = {}, required = false) => (
    // Téléphone : les champs courts vont par deux, les autres gardent toute la largeur.
    <div className={PAIRED.has(k) ? "min-w-0" : "col-span-2 sm:col-span-1"}>
      <Label htmlFor={`s-${k}`} required={required} aide={AIDES[k]}>
        {label}
      </Label>
      <Input
        id={`s-${k}`}
        name={k}
        defaultValue={k === "paymentTermsDays" ? String(supplier?.paymentTermsDays ?? "") : v(k)}
        aria-invalid={!!fe[k]}
        {...props}
      />
      {fe[k] && <p className="mt-1 text-xs text-danger">{fe[k]}</p>}
    </div>
  );
  return (
    <form action={a} onSubmit={aSubmit} className="space-y-4">
      {supplier && <OpenedSince />}
      {supplier && (
        <ChampsLus
          reponse={s}
          valeurs={{
            ...Object.fromEntries(CHAMPS_FUSIONNES.map((k) => [k, supplier[k]])),
            defaultCategory: v("defaultCategory") || "food",
            paymentTermsDays: String(supplier.paymentTermsDays ?? ""),
            leadTimeDays: String(supplier.leadTimeDays ?? ""),
            minOrderHt: money(supplier.minOrderUnit ? supplier.minOrderQuantity : supplier.minOrderHt),
            minOrderUnit: supplier.minOrderUnit ?? "eur",
            joursLivraison: [...(supplier.deliveryDays ?? [])].sort((x, y) => x - y).join(","),
          }}
        />
      )}
      {supplier && <input type="hidden" name="id" value={supplier.id} />}
      <div className="grid grid-cols-2 items-end gap-4">
        <SupplierLookup />
        {field("name", "Nom", { placeholder: "Ex. Metro Paris Nation" }, true)}
        <div className="col-span-2 sm:col-span-1">
          <Label
            htmlFor="s-cat"
            aide="Le type de dépense choisi d'avance quand vous saisissez une facture de ce fournisseur. Vous pouvez le changer à chaque ligne."
          >
            Catégorie proposée pour ses lignes
          </Label>
          <Select id="s-cat" name="defaultCategory" defaultValue={v("defaultCategory") || "food"}>
            {EXPENSE_CATEGORIES.map((c) => (
              <option key={c.code} value={c.code}>
                {c.label}
              </option>
            ))}
          </Select>
        </div>
        <div className="col-span-2 sm:col-span-1">
          <Label htmlFor="s-family">Famille</Label>
          <FamilyPicker id="s-family" name="family" options={families} defaultValue={v("family")} />
          {fe.family && <p className="mt-1 text-xs text-danger">{fe.family}</p>}
        </div>
        {field("contactName", "Contact")}
        {field("phone", "Téléphone", { type: "tel" })}
        {field("email", "E-mail", { type: "email" })}
        {field("orderEmail", "E-mails des commandes", {
          placeholder: "commandes@fournisseur.fr (plusieurs : séparés par une virgule)",
        })}
        {/* Numéro client : saisi par établissement dans Admin ALTAIR depuis la v0.296 ; l'ancien numéro du compte est gardé tel quel. */}
        <input type="hidden" name="customerRef" value={v("customerRef")} />
        {field("paymentTermsDays", "Délai de paiement (jours)", { inputMode: "numeric", placeholder: "Ex. 30" })}
        <div className="col-span-2 grid grid-cols-2 items-end gap-4">
          {field("siret", "SIRET", { inputMode: "numeric", placeholder: "14 chiffres : la fiche se remplit" })}
          {field("vatNumber", "N° de TVA intracommunautaire")}
          <SiretLookup />
        </div>
        <div className="col-span-2">
          <Label htmlFor="s-addressLine">Adresse</Label>
          <AddressField
            id="s-addressLine"
            name="addressLine"
            defaultValue={v("addressLine")}
            kind="address"
            invalid={!!fe.addressLine}
            fill={{ postalCode: "s-postalCode", city: "s-city" }}
            placeholder="Tapez l'adresse : code postal et ville se remplissent"
            lookup={lookupSupplierAddressAction}
          />
          {fe.addressLine && <p className="mt-1 text-xs text-danger">{fe.addressLine}</p>}
        </div>
        {field("postalCode", "Code postal")}
        {field("city", "Ville")}
        <OrderConditions supplier={supplier} />
        <div className="col-span-2">
          <Label htmlFor="s-notes">Notes (jours de livraison…)</Label>
          <textarea
            id="s-notes"
            name="notes"
            defaultValue={v("notes")}
            rows={3}
            className="w-full rounded-btn border border-border bg-field px-3 py-2 text-sm text-fg shadow-xs placeholder:text-muted"
          />
        </div>
      </div>
      <Button type="submit" size="sm" disabled={p}>
        {p ? "Enregistrement…" : supplier ? "Enregistrer les modifications" : "Créer le fournisseur"}
      </Button>
      <div aria-live="polite">
        {s.message && <Alert tone={s.status === "success" ? "success" : "danger"} title={s.message} />}
      </div>
    </form>
  );
}
