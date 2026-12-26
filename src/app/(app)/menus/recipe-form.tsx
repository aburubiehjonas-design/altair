"use client";
import { unitCount } from "@/lib/format/quantite";
import { typedNumber } from "@/lib/format/nombre-saisi";
import { OpenedSince } from "@/components/ui/opened-since";
import { Img } from "@/components/ui/img";
import { useActionState, useCallback, useMemo, useRef, useState, type FormEvent } from "react";
import { ArrowDown, ArrowUp, ImagePlus, Plus, Trash2 } from "lucide-react";
import { IngredientSelect } from "./ingredient-select";
import { saveRecipeAction, type StockState } from "../stocks/actions";
import { Alert, Badge, Button, Input, Label, Select } from "@/components/ui/primitives";
import { cn } from "@/components/ui/cn";
import { FR_VAT_RATES } from "@/lib/finance/vat";
import { formatVatRate } from "@/lib/finance/format";
import { D } from "@/lib/finance/decimal";
import {
  CONTENT_UNITS,
  computeRecipeCost,
  contentLabel,
  conversionIssue,
  conversionIssueMessage,
  convertToItemUnit,
  recipeUnitChoices,
  type ItemContent,
} from "@/lib/finance/stock";
import { setProductContentAction } from "../stocks/product-actions";
import { PORTION_UNIT, costShares, grossQuantity, suggestedPrice } from "@/lib/finance/recipe-graph";
import { formatEUR } from "@/lib/finance/money";
import { ALLERGENS, allergenLabel, mergeAllergens } from "@/lib/recipes/allergens";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { confirmSubmit } from "@/components/ui/confirm-dialog";
import { YIELD_UNIT_CODES } from "@/lib/db/value-lists";
import { recipeDoubt } from "@/lib/recipes/recipe-doubts";
import { guessRecipeCategoryKey, recipeCategoryIconUrl } from "@/lib/recipes/categories";
import { shrinkPhoto } from "@/lib/web/shrink-photo";
import { envoiSansCoupure, MESSAGE_COUPURE, sansCoupure } from "@/lib/web/coupure-reseau";
import { isRedirect } from "@/lib/web/envoi-reussi";
import { writeStored } from "@/lib/react/use-stored";
import { useDraft } from "@/lib/react/use-draft";
import { parseRecipeDraft, recipeDraftWorthKeeping, type RecipeDraft } from "@/lib/recipes/recipe-draft";

export type RecipeCategoryOption = { id: string; key: string | null; name: string; icon: string };

/** `content` : contenance d'une unité achetée au compte (1 bouteille = 75 cl), saisie ou lue dans le nom. */
export type RecipeItemOption = {
  id: string;
  name: string;
  unit: string;
  content?: ItemContent | null;
  price: string | null;
  allergens: string[];
  allergenTraces: string[];
};
export type SubRecipeOption = {
  id: string;
  name: string;
  units: string[];
  portions: string;
  yieldQuantity: string | null;
  yieldUnit: string | null;
  totalCost: string | null;
  subIds: string[];
  allergens: string[];
  allergenTraces: string[];
};
type Line = { key: number; source: string; quantity: string; unit: string; waste: string };
export type RecipeInitial = {
  id?: string;
  name: string;
  course: string;
  categoryId: string | null;
  portions: string;
  sellingPriceTtc: string;
  vatRate: string;
  method: string;
  yieldQuantity: string;
  yieldUnit: string;
  targetMarginPct: string;
  steps: string[];
  allergens: string[];
  allergenTraces: string[];
  lines: { itemId: string | null; subRecipeId: string | null; quantity: string; unit: string; wastePct?: string }[];
};

const COURSES = [
  ["entree", "Entrée"],
  ["plat", "Plat"],
  ["dessert", "Dessert"],
  ["boisson", "Boisson"],
  ["accompagnement", "Accompagnement"],
  ["preparation", "Préparation de base"],
] as const;
const norm = (v: string) => typedNumber(v, "€%");
const isNum = (v: string) => /^\d+(\.\d+)?$/.test(norm(v));
const pct = (d: D) => `${d.toString().replace(".", ",")} %`;
let seq = 1;

/** Fiche technique complète : ingrédients et préparations, rendement, étapes, allergènes, marge visée. */
export function RecipeForm({
  items,
  subs,
  initial,
  defaultMarginPct,
  categories = [],
  draftKey = null,
}: {
  items: RecipeItemOption[];
  subs: SubRecipeOption[];
  initial: RecipeInitial;
  defaultMarginPct: string;
  categories?: RecipeCategoryOption[];
  /** Création : saisie gardée sur l'appareil sous cette clé jusqu'à l'enregistrement. */
  draftKey?: string | null;
}) {
  const send = useMemo(
    () => async (prev: StockState, f: FormData) => {
      try {
        return await saveRecipeAction(prev, f);
      } catch (e) {
        // Redirection : fiche créée, le brouillon n'a plus lieu d'être.
        if (draftKey && isRedirect(e)) writeStored(draftKey, null);
        throw e;
      }
    },
    [draftKey],
  );
  const [state, action, pending] = useActionState<StockState, FormData>(sansCoupure(send, { uneFois: true }), {
    status: "idle",
    message: null,
  });
  const actionSubmit = useKeptSubmit(state, action);
  const [head, setHead] = useState({
    name: initial.name,
    course: initial.course,
    categoryId: initial.categoryId ?? "",
    portions: initial.portions,
    sellingPriceTtc: initial.sellingPriceTtc,
    vatRate: initial.vatRate,
    method: initial.method,
    yieldQuantity: initial.yieldQuantity,
    yieldUnit: initial.yieldUnit,
    targetMarginPct: initial.targetMarginPct,
  });
  const [lines, setLines] = useState<Line[]>(() =>
    initial.lines.map((l) => ({
      key: seq++,
      source: l.itemId ? `item:${l.itemId}` : `recipe:${l.subRecipeId}`,
      quantity: l.quantity,
      unit: l.unit,
      waste: l.wastePct ?? "",
    })),
  );
  const [steps, setSteps] = useState<string[]>(initial.steps.length ? initial.steps : [""]);
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [extra, setExtra] = useState({ contains: initial.allergens, traces: initial.allergenTraces });
  // Photo du plat dès la création (v0.221) : réduite dans le navigateur puis envoyée avec la fiche.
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
  // Catégorie : choisie, sinon devinée d'après le nom et le type (« Pizza margherita » → Pizzas).
  const guessedCategory = useMemo(() => {
    const k = guessRecipeCategoryKey(head.name, head.course);
    return categories.find((c) => c.key === k) ?? null;
  }, [head.name, head.course, categories]);
  const shownCategory = categories.find((c) => c.id === head.categoryId) ?? guessedCategory;

  const itemsById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const subsById = useMemo(() => new Map(subs.map((r) => [r.id, r])), [subs]);
  // Une préparation qui utilise déjà cette fiche (même indirectement) ne peut pas y être ajoutée.
  const allowedSubs = useMemo(() => {
    if (!initial.id) return subs;
    const blocked = new Set<string>([initial.id]);
    let grew = true;
    while (grew) {
      grew = false;
      for (const r of subs)
        if (!blocked.has(r.id) && r.subIds.some((x) => blocked.has(x))) {
          blocked.add(r.id);
          grew = true;
        }
    }
    return subs.filter((r) => !blocked.has(r.id));
  }, [subs, initial.id]);

  const resolve = useCallback(
    (source: string) => {
      const [kind, id] = source.split(":") as ["item" | "recipe", string];
      return kind === "item"
        ? { kind, item: itemsById.get(id), sub: undefined }
        : { kind, item: undefined, sub: subsById.get(id) };
    },
    [itemsById, subsById],
  );
  // Contenances saisies ici (1 bouteille = 75 cl) : prises en compte tout de suite, sans recharger la page.
  const [contents, setContents] = useState<Record<string, ItemContent | null>>({});
  const contentOf = useCallback(
    (it: RecipeItemOption) => (it.id in contents ? contents[it.id] : it.content) ?? null,
    [contents],
  );
  const unitsFor = (source: string) => {
    const r = resolve(source);
    return r.item ? recipeUnitChoices(r.item.unit) : r.sub ? r.sub.units : [];
  };
  const update = (key: number, patch: Partial<Line>) =>
    setLines((ls) => ls.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  // Rien n'est choisi d'avance : le premier produit de la liste restait dans la fiche quand on oubliait de le changer.
  const add = () => setLines((ls) => [...ls, { key: seq++, source: "", quantity: "", unit: "", waste: "" }]);

  // Aperçu par le même moteur que le serveur (decimal.js).
  const preview = useMemo(() => {
    try {
      const costLines = lines.map((l) => {
        const r = resolve(l.source);
        const net = isNum(l.quantity) ? norm(l.quantity) : "0";
        const w = norm(l.waste);
        const quantity = /^\d{1,2}(\.\d{1,2})?$/.test(w) ? grossQuantity(net, w) : net;
        if (r.item)
          return {
            quantity,
            unit: l.unit,
            itemUnit: r.item.unit,
            unitPriceHt: r.item.price,
            itemContent: contentOf(r.item),
          };
        const sub = r.sub;
        if (!sub || !sub.totalCost) return { quantity, unit: l.unit, itemUnit: l.unit, unitPriceHt: null };
        if (l.unit === PORTION_UNIT)
          return {
            quantity,
            unit: l.unit,
            itemUnit: PORTION_UNIT,
            unitPriceHt: new D(sub.totalCost).div(sub.portions).toString(),
          };
        return {
          quantity,
          unit: l.unit,
          itemUnit: sub.yieldUnit ?? l.unit,
          unitPriceHt: sub.yieldQuantity ? new D(sub.totalCost).div(sub.yieldQuantity).toString() : null,
        };
      });
      return computeRecipeCost(
        costLines,
        isNum(head.portions) && !new D(norm(head.portions)).isZero() ? norm(head.portions) : "1",
        /^\d+(\.\d{1,2})?$/.test(norm(head.sellingPriceTtc)) ? norm(head.sellingPriceTtc) : null,
        head.vatRate,
      );
    } catch {
      return null;
    }
  }, [lines, head, resolve, contentOf]);
  const shares = preview ? costShares(preview.lineCosts) : [];
  const margin = head.targetMarginPct.trim() ? norm(head.targetMarginPct) : defaultMarginPct;
  const suggestion =
    preview?.costPerPortion && /^\d{1,2}(\.\d+)?$/.test(margin)
      ? suggestedPrice(preview.costPerPortion, margin, head.vatRate)
      : null;

  const derived = mergeAllergens(
    lines.map((l) => {
      const r = resolve(l.source);
      const s = r.item ?? r.sub;
      return { contains: s?.allergens ?? [], traces: s?.allergenTraces ?? [] };
    }),
  );
  const total = mergeAllergens([derived, extra]);
  const toggle = (k: "contains" | "traces", code: string) =>
    setExtra((e) => ({ ...e, [k]: e[k].includes(code) ? e[k].filter((c) => c !== code) : [...e[k], code] }));

  const payload = JSON.stringify({
    ...head,
    categoryId: head.categoryId || null,
    steps: steps.map((s) => s.trim()).filter(Boolean),
    allergens: extra.contains,
    allergenTraces: extra.traces,
    effectiveFrom: effectiveFrom || null,
    yieldQuantity: head.yieldQuantity.trim() || null,
    yieldUnit: head.yieldQuantity.trim() ? head.yieldUnit || null : null,
    targetMarginPct: head.targetMarginPct.trim() || null,
    lines: lines.map((l) => {
      const [kind, id] = l.source.split(":");
      return {
        itemId: kind === "item" ? id : null,
        subRecipeId: kind === "recipe" ? id : null,
        quantity: norm(l.quantity),
        unit: l.unit,
        wastePct: norm(l.waste) || null,
      };
    }),
  });
  // Unité probablement fausse (250 kg pour 250 g) : relue avant l'enregistrement.
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    const yields = isNum(head.yieldQuantity);
    const message = recipeDoubt({
      preparation: head.course === "preparation",
      portions: isNum(head.portions) ? norm(head.portions) : "0",
      yieldQuantity: yields ? norm(head.yieldQuantity) : null,
      yieldUnit: yields ? head.yieldUnit || "kg" : null,
      lines: lines.flatMap((l) => {
        const r = resolve(l.source);
        const name = r.item?.name ?? r.sub?.name;
        return name && isNum(l.quantity) ? [{ name, quantity: norm(l.quantity), unit: l.unit }] : [];
      }),
    });
    if (message) confirmSubmit(e, { message, confirmLabel: "Oui, enregistrer", danger: false }, actionSubmit);
    else actionSubmit(e);
  };
  const moveStep = (i: number, d: -1 | 1) =>
    setSteps((st) => {
      const n = [...st];
      const j = i + d;
      if (j < 0 || j >= n.length) return st;
      [n[i], n[j]] = [n[j]!, n[i]!];
      return n;
    });

  // Brouillon : écrit une demi-seconde après la dernière frappe, relu seulement tant que rien n'est tapé.
  const current: RecipeDraft = {
    head,
    lines: lines.map(({ source, quantity, unit, waste }) => ({ source, quantity, unit, waste })),
    steps,
    extra,
  };
  const draft = useDraft(draftKey, JSON.stringify(current), recipeDraftWorthKeeping(current));
  const found = parseRecipeDraft(
    draft.found,
    Object.keys(head),
    (s) => itemsById.has(s.slice(5)) || subsById.has(s.slice(7)),
  );

  return (
    <form data-brouillon={draftKey ? "" : undefined} action={action} onSubmit={onSubmit} className="space-y-8">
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
                setLines(found.lines.map((l) => ({ ...l, key: seq++ })));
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
      {initial.id && <input type="hidden" name="id" value={initial.id} />}
      {initial.id && <OpenedSince />}
      <input type="hidden" name="payload" value={payload} />
      {!initial.id && (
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
              {photo?.busy
                ? "Réduction…"
                : photo
                  ? "Prête : envoyée avec la fiche."
                  : "Facultative, modifiable ensuite."}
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
      )}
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

      <section>
        <h3 className="mb-3 text-body font-semibold text-fg">Ingrédients et préparations (pour la recette entière)</h3>
        {!items.length && !allowedSubs.length ? (
          <Alert tone="info" title="Aucun produit disponible">
            Créez d&apos;abord vos produits dans Stock, ou saisissez une facture d&apos;achat.
          </Alert>
        ) : (
          <div className="space-y-2">
            <div
              className="hidden grid-cols-[1fr_7rem_6rem_5rem_6rem_4rem_2.5rem] gap-2 px-0.5 text-xs font-semibold text-muted lg:grid"
              aria-hidden
            >
              <span>Ingrédient</span>
              <span className="text-right">Quantité</span>
              <span>Unité</span>
              <span className="text-right" title="Perte de préparation (épluchage, parage, cuisson)">
                Perte %
              </span>
              <span className="text-right">Coût</span>
              <span className="text-right">Part</span>
              <span />
            </div>
            {lines.map((l, i) => {
              const r = resolve(l.source);
              const cost = preview?.lineCosts[i];
              const share = shares[i];
              const content = r.item ? contentOf(r.item) : null;
              const issue = r.item ? conversionIssue(l.unit, r.item.unit, content) : null;
              return (
                <div
                  key={l.key}
                  className="grid grid-cols-[1fr_auto] items-center gap-2 rounded-xl border border-border bg-surface-2/60 p-3 lg:grid-cols-[1fr_7rem_6rem_5rem_6rem_4rem_2.5rem] lg:rounded-none lg:border-0 lg:bg-transparent lg:p-0"
                >
                  <IngredientSelect
                    index={i + 1}
                    source={l.source}
                    items={items}
                    subs={allowedSubs}
                    onChoose={(source) => {
                      const u = unitsFor(source);
                      update(l.key, { source, unit: u.includes(l.unit) ? l.unit : (u[0] ?? l.unit) });
                    }}
                  />
                  <div className="col-span-2 flex flex-wrap items-center gap-2 lg:contents">
                    <Input
                      aria-label={`Quantité ${i + 1}`}
                      inputMode="decimal"
                      value={l.quantity}
                      onChange={(e) => update(l.key, { quantity: e.target.value })}
                      className="h-10 min-w-0 flex-1 basis-20 text-right text-meta lg:h-9"
                      placeholder="0,250"
                    />
                    <Select
                      aria-label={`Unité ${i + 1}`}
                      value={l.unit}
                      onChange={(e) => update(l.key, { unit: e.target.value })}
                      className="h-10 min-w-0 flex-1 basis-20 text-meta lg:h-9"
                    >
                      {(unitsFor(l.source).length ? unitsFor(l.source) : [l.unit]).map((u) => (
                        <option key={u} value={u}>
                          {u === PORTION_UNIT ? "portion(s)" : u || "—"}
                        </option>
                      ))}
                    </Select>
                    <Input
                      aria-label={`Perte de préparation ${i + 1} (%)`}
                      inputMode="decimal"
                      value={l.waste}
                      onChange={(e) => update(l.key, { waste: e.target.value })}
                      className="h-10 min-w-0 flex-1 basis-20 text-right text-meta lg:h-9"
                      placeholder="Perte %"
                      title="Perte de préparation en % du brut (épluchage, parage, cuisson). Renseignée, la quantité est nette."
                    />
                  </div>
                  <span className="num text-sm lg:text-right">
                    {cost && l.quantity.trim() ? (
                      formatEUR(cost)
                    ) : cost === null && l.source ? (
                      <span className="text-xs text-warning">{issue ? "unité ?" : "prix ?"}</span>
                    ) : (
                      "—"
                    )}
                  </span>
                  <span className="num hidden text-right text-xs text-muted lg:block">{share ? pct(share) : ""}</span>
                  <button
                    type="button"
                    onClick={() => setLines((ls) => ls.filter((x) => x.key !== l.key))}
                    className="grid h-10 w-9 place-items-center justify-self-end rounded-btn text-muted hover:bg-danger/8 hover:text-danger"
                    aria-label={`Retirer l'ingrédient ${i + 1}`}
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                  {r.item && (issue || (content && l.unit !== r.item.unit)) && (
                    <UnitNote
                      item={r.item}
                      unit={l.unit}
                      quantity={l.quantity}
                      content={content}
                      issue={issue}
                      onContent={(c) => setContents((m) => ({ ...m, [r.item!.id]: c }))}
                    />
                  )}
                </div>
              );
            })}
            <Button type="button" variant="secondary" size="sm" onClick={add}>
              <Plus className="h-4 w-4" /> Ajouter un ingrédient
            </Button>
            <p className="text-xs text-muted">
              Unité : dosez en L, cl, ml, kg ou g, même un produit acheté à la bouteille ou à la pièce. ALTAIR convertit
              seul vers l&apos;unité d&apos;achat (ex. 4 cl d&apos;une bouteille de 75 cl) ; il ne convertit jamais un
              poids en volume sans densité connue.
            </p>
            <p className="text-xs text-muted">
              Perte % : part perdue à la préparation (ex. 20 % pour des carottes épluchées). Renseignée, la quantité
              saisie est nette et ALTAIR compte le brut (nette ÷ (1 − perte)) dans le coût, le stock et les commandes.
            </p>
            {allowedSubs.length > 0 && (
              <p className="text-xs text-muted">
                Les préparations (fond, sauce, pâte…) sont vos autres fiches : leur coût et leurs allergènes sont repris
                automatiquement.
              </p>
            )}
          </div>
        )}
      </section>

      <section>
        <h3 className="mb-3 text-body font-semibold text-fg">Étapes de fabrication</h3>
        <ol className="space-y-2">
          {steps.map((st, i) => (
            <li key={i} className="flex items-start gap-2">
              <span className="num mt-2 w-6 shrink-0 text-right text-sm font-semibold text-accent">{i + 1}.</span>
              <textarea
                aria-label={`Étape ${i + 1}`}
                rows={2}
                value={st}
                onChange={(e) => setSteps((s) => s.map((x, j) => (j === i ? e.target.value : x)))}
                className="min-h-10 w-full rounded-btn border border-border px-3 py-2 text-sm text-fg"
                placeholder={i === 0 ? "Ex. Tailler les échalotes en ciselé." : ""}
              />
              <div className="flex shrink-0 flex-col">
                <button
                  type="button"
                  aria-label={`Monter l'étape ${i + 1}`}
                  onClick={() => moveStep(i, -1)}
                  disabled={i === 0}
                  className="grid h-6 w-10 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-30 touch-manipulation"
                >
                  <ArrowUp className="h-3.5 w-3.5" />
                </button>
                <button
                  type="button"
                  aria-label={`Descendre l'étape ${i + 1}`}
                  onClick={() => moveStep(i, 1)}
                  disabled={i === steps.length - 1}
                  className="grid h-6 w-10 place-items-center rounded-md text-muted hover:bg-surface-2 hover:text-fg disabled:opacity-30 touch-manipulation"
                >
                  <ArrowDown className="h-3.5 w-3.5" />
                </button>
              </div>
              <button
                type="button"
                aria-label={`Supprimer l'étape ${i + 1}`}
                onClick={() => setSteps((s) => (s.length > 1 ? s.filter((_, j) => j !== i) : [""]))}
                className="grid h-10 w-9 shrink-0 place-items-center rounded-btn text-muted hover:bg-danger/8 hover:text-danger"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            </li>
          ))}
        </ol>
        <Button
          type="button"
          variant="secondary"
          size="sm"
          className="mt-2"
          onClick={() => setSteps((s) => [...s, ""])}
        >
          <Plus className="h-4 w-4" /> Ajouter une étape
        </Button>
      </section>

      <section>
        <h3 className="mb-1 text-body font-semibold text-fg">Allergènes</h3>
        <p className="mb-3 text-xs text-muted">
          Repris des fiches produits et des préparations. Cochez en plus ce qui vient de la cuisine (ex. friture
          commune, contamination possible).
        </p>
        <p className="mb-3 text-sm">
          {total.contains.length ? (
            <>
              Contient :{" "}
              {total.contains.map((c) => (
                <Badge key={c} tone="danger" className="mr-1">
                  {allergenLabel(c)}
                </Badge>
              ))}
            </>
          ) : (
            <span className="text-muted">Aucun allergène déclaré.</span>
          )}
          {total.traces.length > 0 && (
            <span className="ml-2">
              Traces :{" "}
              {total.traces.map((c) => (
                <Badge key={c} tone="warning" className="mr-1">
                  {allergenLabel(c)}
                </Badge>
              ))}
            </span>
          )}
        </p>
        <div className="overflow-x-auto">
          <table className="text-sm">
            <thead className="text-xs font-semibold text-muted">
              <tr>
                <th className="py-2 pr-4 text-left">Allergène</th>
                <th className="px-3">Contient</th>
                <th className="px-3">Traces</th>
                <th className="pl-3 text-left">Origine</th>
              </tr>
            </thead>
            <tbody>
              {ALLERGENS.map((a) => {
                const fromIng = derived.contains.includes(a.code)
                  ? "contient"
                  : derived.traces.includes(a.code)
                    ? "traces"
                    : null;
                return (
                  <tr key={a.code} className="border-t border-border/60">
                    <td className="py-1.5 pr-4" title={a.hint}>
                      {a.label}
                    </td>
                    <td className="px-3 text-center">
                      <input
                        type="checkbox"
                        aria-label={`${a.label} : contient`}
                        className="h-5 w-5"
                        checked={extra.contains.includes(a.code) || derived.contains.includes(a.code)}
                        disabled={derived.contains.includes(a.code)}
                        onChange={() => toggle("contains", a.code)}
                      />
                    </td>
                    <td className="px-3 text-center">
                      <input
                        type="checkbox"
                        aria-label={`${a.label} : traces`}
                        className="h-5 w-5"
                        checked={extra.traces.includes(a.code) || derived.traces.includes(a.code)}
                        disabled={derived.traces.includes(a.code) || derived.contains.includes(a.code)}
                        onChange={() => toggle("traces", a.code)}
                      />
                    </td>
                    <td className={cn("pl-3 text-xs", fromIng ? "text-muted" : "text-muted")}>
                      {fromIng
                        ? "ingrédients"
                        : extra.contains.includes(a.code) || extra.traces.includes(a.code)
                          ? "ajouté à la main"
                          : ""}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      </section>

      <div>
        <Label htmlFor="r-method">Notes, dressage, conservation</Label>
        <textarea
          id="r-method"
          rows={3}
          value={head.method}
          onChange={(e) => setHead({ ...head, method: e.target.value })}
          className="w-full rounded-btn border border-border px-3 py-2 text-sm text-fg"
        />
      </div>

      <div className="[@media(max-height:640px)]:static z-10 -mx-5 border-t border-border bg-surface/95 px-5 py-3 backdrop-blur sm:sticky sm:bottom-[var(--tabbar-h)] sm:-mx-6 sm:px-6">
        <div className="flex flex-wrap items-start justify-between gap-x-6 gap-y-3">
          <dl
            className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1 text-sm max-sm:w-full sm:grid-cols-[auto_auto_auto_auto] sm:gap-y-0.5"
            aria-live="polite"
          >
            <dt className="text-muted">Coût matière total</dt>
            <dd className="num text-right">{preview?.totalCost ? formatEUR(preview.totalCost) : "Donnée manquante"}</dd>
            <dt className="font-medium">Coût par portion</dt>
            <dd className="num text-right font-medium">
              {preview?.costPerPortion ? formatEUR(preview.costPerPortion) : "Donnée manquante"}
            </dd>
            <dt className="text-muted">Prix de vente HT</dt>
            <dd className="num text-right">{preview?.sellingPriceHt ? formatEUR(preview.sellingPriceHt) : "—"}</dd>
            <dt className="font-medium">Coût nourriture</dt>
            <dd className="num text-right font-medium">{preview?.foodCostPct ? pct(preview.foodCostPct) : "—"}</dd>
            <dt className="text-muted">Prix conseillé TTC</dt>
            <dd className="num text-right">
              {suggestion ? (
                <button
                  type="button"
                  className="font-semibold text-accent underline underline-offset-2"
                  title={`Pour ${margin.replace(".", ",")} % de marge : ${formatEUR(suggestion.ht.round())} HT`}
                  onClick={() =>
                    setHead({ ...head, sellingPriceTtc: suggestion.ttcRounded.toFixed().replace(".", ",") })
                  }
                >
                  {formatEUR(suggestion.ttcRounded)}
                </button>
              ) : (
                "—"
              )}
            </dd>
            <dt className="text-muted">Marge brute</dt>
            <dd className="num text-right">
              {preview?.foodCostPct ? pct(new D(100).minus(preview.foodCostPct)) : "—"}
            </dd>
          </dl>
          <div className="flex flex-wrap items-end gap-3">
            {initial.id && (
              <div>
                <Label htmlFor="r-effective">Nouvelle composition à partir du</Label>
                <Input
                  id="r-effective"
                  type="date"
                  value={effectiveFrom}
                  onChange={(e) => setEffectiveFrom(e.target.value)}
                  className="w-40"
                  aria-describedby="r-effective-hint"
                />
              </div>
            )}
            <Button type="submit" disabled={pending}>
              {pending ? "Enregistrement…" : "Enregistrer la fiche"}
            </Button>
          </div>
        </div>
        {initial.id && (
          <p id="r-effective-hint" className="mt-2 text-xs text-muted">
            Si vous changez les ingrédients, les quantités, les portions ou le rendement, une nouvelle version de la
            fiche est créée à cette date (vide = aujourd&apos;hui). Les ventes d&apos;avant gardent l&apos;ancienne
            composition dans le stock théorique et le menu engineering.
          </p>
        )}
        {preview?.foodCostPct && new D(100).minus(preview.foodCostPct).lt(margin) && (
          <p className="mt-2 text-xs text-warning">
            Marge sous l&apos;objectif de {margin.replace(".", ",")} % : augmentez le prix (conseillé{" "}
            {suggestion ? formatEUR(suggestion.ttcRounded) : "—"} TTC) ou revoyez le grammage.
          </p>
        )}
        <div aria-live="polite" className="mt-2 empty:hidden">
          {state.message && <Alert tone={state.status === "success" ? "success" : "danger"} title={state.message} />}
        </div>
      </div>
    </form>
  );
}

/**
 * Sous une ligne : la conversion faite (« 1 bouteille = 75 cl · 4 cl = 0,053 bouteille ») ou ce qui manque.
 * Bouteille sans contenance : saisie sur place, enregistrée sur le produit (repris par toutes les fiches).
 */
function UnitNote({
  item,
  unit,
  quantity,
  content,
  issue,
  onContent,
}: {
  item: RecipeItemOption;
  unit: string;
  quantity: string;
  content: ItemContent | null;
  issue: ReturnType<typeof conversionIssue>;
  onContent: (c: ItemContent) => void;
}) {
  const [q, setQ] = useState("");
  const [u, setU] = useState<string>(["kg", "g"].includes(unit) ? unit : unit === "L" || unit === "ml" ? unit : "cl");
  const [busy, setBusy] = useState(false);
  const [err, setErr] = useState<string | null>(null);
  const save = async () => {
    setBusy(true);
    setErr(null);
    const r = await envoiSansCoupure(setProductContentAction(item.id, q, u), {
      ok: false as const,
      message: MESSAGE_COUPURE,
      content: null,
    });
    setBusy(false);
    if (r.ok && r.content) onContent(r.content);
    else setErr(r.message ?? "Contenance non enregistrée.");
  };
  if (!issue && content) {
    let conv: string | null = null;
    if (isNum(quantity)) {
      try {
        conv = unitCount(convertToItemUnit(norm(quantity), unit, item.unit, content).toDecimalPlaces(4), item.unit);
      } catch {
        conv = null;
      }
    }
    return (
      <p className="col-span-2 text-xs text-muted lg:col-span-7">
        {contentLabel(item.unit, content)}
        {content.detected ? " (lu dans le nom du produit)" : ""}
        {conv ? ` · ${quantity.trim()} ${unit} = ${conv}` : ""}
      </p>
    );
  }
  if (!issue) return null;
  return (
    <div className="col-span-2 rounded-btn bg-warning/8 px-3 py-2 text-xs text-fg lg:col-span-7" role="status">
      <p>{conversionIssueMessage(issue, item.name, item.unit, unit)}</p>
      {issue === "content" && (
        <div className="mt-2 flex flex-wrap items-center gap-2">
          <span>1 {item.unit} =</span>
          <Input
            aria-label={`Volume ou poids d'une ${item.unit} de ${item.name}`}
            inputMode="decimal"
            value={q}
            onChange={(e) => setQ(e.target.value)}
            placeholder="75"
            className="h-9 w-20 text-right text-meta"
          />
          <Select aria-label="Unité" value={u} onChange={(e) => setU(e.target.value)} className="h-9 w-20 text-meta">
            {CONTENT_UNITS.map((x) => (
              <option key={x} value={x}>
                {x}
              </option>
            ))}
          </Select>
          <Button type="button" size="sm" variant="secondary" disabled={busy || !q.trim()} onClick={save}>
            {busy ? "Enregistrement…" : "Enregistrer sur le produit"}
          </Button>
          {err && (
            <span role="alert" className="text-danger">
              {err}
            </span>
          )}
        </div>
      )}
    </div>
  );
}
