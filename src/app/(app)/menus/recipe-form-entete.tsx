"use client";
/** Le haut de la fiche technique : brouillon retrouvé, photo, nom, prix, catégorie, marge et rendement. */

import { Img } from "@/components/ui/img";
import { useMemo, useRef, useState } from "react";
import { ImagePlus } from "lucide-react";
import { Alert, Button, Input, Label, Select } from "@/components/ui/primitives";
import { FR_VAT_RATES } from "@/lib/finance/vat";
import { formatVatRate } from "@/lib/finance/format";
import { D } from "@/lib/finance/decimal";
import { YIELD_UNIT_CODES } from "@/lib/db/value-lists";
import { guessRecipeCategoryKey, recipeCategoryIconUrl } from "@/lib/recipes/categories";
import { shrinkPhoto } from "@/lib/web/shrink-photo";
import { type Fiche } from "./recipe-form-etat";
import { pct, nouvelleCle } from "./recipe-form-commun";
const COURSES = [
  ["entree", "Entrée"],
  ["plat", "Plat"],
  ["dessert", "Dessert"],
  ["boisson", "Boisson"],
  ["accompagnement", "Accompagnement"],
  ["preparation", "Préparation de base"],
] as const;
/** Une saisie commencée sur cet appareil : la reprendre ou l'effacer. */
export function BrouillonRetrouve({ f }: { f: Fiche }) {
  const { setHead, setLines, setSteps, setExtra, draft, found } = f;
  return (
    <>
      {found && (
        <Alert
          tone="warning"
          title={
            found.head.name?.trim()
              ? `Fiche commencée sur cet appareil : ${found.head.name.trim()}`
              : "Une fiche commencée a été retrouvée sur cet appareil"
          }
        >
          <div className="mt-2 flex flex-wrap gap-2" data-recipe-draft>
            <Button
              type="button"
              size="sm"
              onClick={() => {
                setHead((h) => ({ ...h, ...found.head }));
                setLines(found.lines.map((l) => ({ ...l, key: nouvelleCle() })));
                setSteps(found.steps.length ? found.steps : [""]);
                setExtra(found.extra);
              }}
            >
              Reprendre
            </Button>
            <Button type="button" size="sm" variant="ghost" onClick={draft.drop}>
              Effacer
            </Button>
          </div>
        </Alert>
      )}
    </>
  );
}

/** Photo du plat dès la création (v0.221) : réduite dans le navigateur puis envoyée avec la fiche. */
export function PhotoDuPlat() {
  const photoInput = useRef<HTMLInputElement>(null);
  const [photo, setPhoto] = useState<{ url: string; busy: boolean } | null>(null);
  const pickPhoto = async (file: File | undefined) => {
    if (!file) return;
    setPhoto({ url: URL.createObjectURL(file), busy: true });
    let blob: Blob = file;
    try {
      blob = await shrinkPhoto(file);
    } catch {
      /* envoi tel quel */
    }
    const dt = new DataTransfer();
    dt.items.add(new File([blob], "plat.jpg", { type: blob.type || "image/jpeg" }));
    if (photoInput.current) photoInput.current.files = dt.files;
    setPhoto({ url: URL.createObjectURL(blob), busy: false });
  };
  return (
    <div className="flex items-center gap-4">
      <label
        className="relative grid h-24 w-24 shrink-0 cursor-pointer place-items-center overflow-hidden rounded-2xl border border-dashed border-border-strong bg-surface-2/60 text-muted hover:border-accent hover:text-accent"
        data-recipe-photo-pick
      >
        {photo ? (
          <Img src={photo.url} alt="Photo du plat" className="h-full w-full object-cover" />
        ) : (
          <ImagePlus className="h-7 w-7" aria-hidden />
        )}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          className="sr-only"
          aria-label="Photo du plat"
          onChange={(e) => void pickPhoto(e.target.files?.[0])}
        />
      </label>
      <input ref={photoInput} type="file" name="photo" className="hidden" tabIndex={-1} aria-hidden />
      <div className="text-sm">
        <p className="font-semibold text-fg">Photo du plat</p>
        <p className="text-muted">
          {photo?.busy ? "Réduction…" : photo ? "Prête : envoyée avec la fiche." : "Facultative, modifiable ensuite."}
        </p>
        {!photo?.busy && (
          <label className="mt-1 mr-3 hidden cursor-pointer text-xs font-semibold text-accent underline underline-offset-2 pointer-coarse:inline-flex pointer-coarse:min-h-11 pointer-coarse:items-center">
            Prendre une photo
            <input
              type="file"
              accept="image/jpeg,image/png,image/webp"
              capture="environment"
              className="sr-only"
              onChange={(e) => void pickPhoto(e.target.files?.[0])}
            />
          </label>
        )}
        {photo && !photo.busy && (
          <button
            type="button"
            className="mt-1 text-xs font-semibold text-muted underline underline-offset-2 hover:text-danger"
            onClick={() => {
              setPhoto(null);
              if (photoInput.current) photoInput.current.value = "";
            }}
          >
            Retirer
          </button>
        )}
      </div>
    </div>
  );
}

/** Nom, type, portions, prix de vente et TVA. */
export function NomEtPrix({ f }: { f: Fiche }) {
  const { head, setHead } = f;
  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-6">
      <div className="lg:col-span-2">
        <Label htmlFor="r-name" required>
          Nom
        </Label>
        <Input
          id="r-name"
          value={head.name}
          onChange={(e) => setHead({ ...head, name: e.target.value })}
          placeholder="Ex. Entrecôte, frites maison"
        />
      </div>
      <div>
        <Label htmlFor="r-course" required>
          Type
        </Label>
        <Select id="r-course" value={head.course} onChange={(e) => setHead({ ...head, course: e.target.value })}>
          {COURSES.map(([c, l]) => (
            <option key={c} value={c}>
              {l}
            </option>
          ))}
        </Select>
      </div>
      <div>
        <Label htmlFor="r-portions" required>
          Portions
        </Label>
        <Input
          id="r-portions"
          inputMode="decimal"
          value={head.portions}
          onChange={(e) => setHead({ ...head, portions: e.target.value })}
        />
      </div>
      <div className="grid grid-cols-[1fr_auto] gap-2 lg:col-span-2 [&_label]:whitespace-nowrap">
        <div>
          <Label htmlFor="r-price">Prix de vente TTC</Label>
          <Input
            id="r-price"
            inputMode="decimal"
            value={head.sellingPriceTtc}
            onChange={(e) => setHead({ ...head, sellingPriceTtc: e.target.value })}
            placeholder="18,50"
          />
        </div>
        <div>
          <Label htmlFor="r-vat">TVA</Label>
          <Select
            id="r-vat"
            value={head.vatRate}
            onChange={(e) => setHead({ ...head, vatRate: e.target.value })}
            className="w-24"
          >
            {FR_VAT_RATES.map((r) => (
              <option key={r.code} value={r.rate}>
                {formatVatRate(r.rate)}
              </option>
            ))}
          </Select>
        </div>
      </div>
    </div>
  );
}

/** Catégorie, marge visée et rendement d'une préparation. */
export function CategorieEtMarge({ f }: { f: Fiche }) {
  const { defaultMarginPct, categories, head, setHead } = f;
  // Catégorie : choisie, sinon devinée d'après le nom et le type (« Pizza margherita » → Pizzas).
  const guessedCategory = useMemo(() => {
    const k = guessRecipeCategoryKey(head.name, head.course);
    return categories.find((c) => c.key === k) ?? null;
  }, [head.name, head.course, categories]);
  const shownCategory = categories.find((c) => c.id === head.categoryId) ?? guessedCategory;

  return (
    <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-5">
      {categories.length > 0 && (
        <div className="lg:col-span-2">
          <Label htmlFor="r-category">Catégorie</Label>
          <div className="flex items-center gap-2">
            <Img src={recipeCategoryIconUrl(shownCategory?.icon)} alt="" className="h-9 w-9 shrink-0" aria-hidden />
            <Select
              id="r-category"
              value={head.categoryId}
              onChange={(e) => setHead({ ...head, categoryId: e.target.value })}
              data-recipe-category
            >
              <option value="">Automatique{guessedCategory ? ` : ${guessedCategory.name}` : ""}</option>
              {categories.map((c) => (
                <option key={c.id} value={c.id}>
                  {c.name}
                </option>
              ))}
            </Select>
          </div>
        </div>
      )}
      <div>
        <Label
          htmlFor="r-margin"
          aide="La part du prix de vente hors TVA qui doit vous rester après avoir payé les ingrédients. ALTAIR s'en sert pour conseiller un prix de vente."
        >
          Marge brute minimum
        </Label>
        <div className="flex items-center gap-2">
          <Input
            id="r-margin"
            inputMode="decimal"
            value={head.targetMarginPct}
            onChange={(e) => setHead({ ...head, targetMarginPct: e.target.value })}
            placeholder={defaultMarginPct.replace(".", ",")}
            className="w-24"
          />
          <span className="text-sm text-muted">%</span>
        </div>
        <p className="mt-1 text-xs text-muted">
          Vide : {pct(new D(defaultMarginPct))} (coût nourriture {pct(new D(100).minus(defaultMarginPct))}).
        </p>
      </div>
      <div className="sm:col-span-1 lg:col-span-2">
        <Label htmlFor="r-yield">Rendement (pour une préparation)</Label>
        <div className="flex items-center gap-2">
          <Input
            id="r-yield"
            inputMode="decimal"
            value={head.yieldQuantity}
            onChange={(e) => setHead({ ...head, yieldQuantity: e.target.value, yieldUnit: head.yieldUnit || "kg" })}
            placeholder="Ex. 2,5"
            className="w-24"
          />
          <Select
            aria-label="Unité de rendement"
            value={head.yieldUnit || "kg"}
            onChange={(e) => setHead({ ...head, yieldUnit: e.target.value })}
            className="w-24"
          >
            {YIELD_UNIT_CODES.map((u) => (
              <option key={u} value={u}>
                {u}
              </option>
            ))}
          </Select>
        </div>
        <p className="mt-1 text-xs text-muted">
          Ex. un fond brun qui donne 2 L : d&apos;autres fiches pourront l&apos;utiliser en L ou en cl.
        </p>
      </div>
    </div>
  );
}
