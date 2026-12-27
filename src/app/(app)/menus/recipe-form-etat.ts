"use client";
/** L'état de la fiche technique : saisie, brouillon, coût en direct et envoi. */

import { useActionState, useCallback, useMemo, useState, type FormEvent } from "react";
import { saveRecipeAction, type StockState } from "../stocks/actions";
import { recipeUnitChoices, type ItemContent } from "@/lib/finance/stock";
import { costShares, suggestedPrice } from "@/lib/finance/recipe-graph";
import { mergeAllergens } from "@/lib/recipes/allergens";
import { uncheckedAllergens } from "@/lib/recipes/recipe-allergens";
import { useKeptSubmit } from "@/components/ui/kept-submit";
import { confirmSubmit } from "@/components/ui/confirm-dialog";
import { sansCoupure } from "@/lib/web/coupure-reseau";
import { isRedirect } from "@/lib/web/envoi-reussi";
import { writeStored } from "@/lib/react/use-stored";
import { useDraft } from "@/lib/react/use-draft";
import { parseRecipeDraft, recipeDraftWorthKeeping, type RecipeDraft } from "@/lib/recipes/recipe-draft";
import {
  type Line,
  type RecipeItemOption,
  type RecipeCategoryOption,
  type RecipeInitial,
  type SubRecipeOption,
  norm,
  nouvelleCle,
} from "./recipe-form-commun";
import { calculerApercu, donneesEnvoyees, douteSur, preparationsPossibles } from "./recipe-form-calculs";

export interface EntreeFiche {
  items: RecipeItemOption[];
  subs: SubRecipeOption[];
  initial: RecipeInitial;
  defaultMarginPct: string;
  categories?: RecipeCategoryOption[];
  /** Création : saisie gardée sur l'appareil sous cette clé jusqu'à l'enregistrement. */
  draftKey?: string | null;
}

export type Fiche = ReturnType<typeof useFiche>;

/** Tout ce que les blocs de la fiche lisent et modifient. */
export function useFiche({ items, subs, initial, defaultMarginPct, categories = [], draftKey = null }: EntreeFiche) {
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
      key: nouvelleCle(),
      source: l.itemId ? `item:${l.itemId}` : `recipe:${l.subRecipeId}`,
      quantity: l.quantity,
      unit: l.unit,
      waste: l.wastePct ?? "",
    })),
  );
  const [steps, setSteps] = useState<string[]>(initial.steps.length ? initial.steps : [""]);
  const [effectiveFrom, setEffectiveFrom] = useState("");
  const [extra, setExtra] = useState({ contains: initial.allergens, traces: initial.allergenTraces });
  const itemsById = useMemo(() => new Map(items.map((i) => [i.id, i])), [items]);
  const subsById = useMemo(() => new Map(subs.map((r) => [r.id, r])), [subs]);
  // Une préparation qui utilise déjà cette fiche (même indirectement) ne peut pas y être ajoutée.
  const allowedSubs = useMemo(() => preparationsPossibles(subs, initial.id), [subs, initial.id]);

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
  const add = () => setLines((ls) => [...ls, { key: nouvelleCle(), source: "", quantity: "", unit: "", waste: "" }]);

  // Aperçu par le même moteur que le serveur (decimal.js).
  const preview = useMemo(() => calculerApercu(lines, head, resolve, contentOf), [lines, head, resolve, contentOf]);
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
  const unchecked = uncheckedAllergens({
    ...total,
    undeclared: [
      ...new Set(
        lines.flatMap((l) => {
          const r = resolve(l.source);
          return (r.item ?? r.sub)?.allergensToCheck ?? [];
        }),
      ),
    ],
  });
  const toggle = (k: "contains" | "traces", code: string) =>
    setExtra((e) => ({ ...e, [k]: e[k].includes(code) ? e[k].filter((c) => c !== code) : [...e[k], code] }));

  const payload = donneesEnvoyees(head, lines, steps, extra, effectiveFrom);
  // Unité probablement fausse (250 kg pour 250 g) : relue avant l'enregistrement.
  const onSubmit = (e: FormEvent<HTMLFormElement>) => {
    const message = douteSur(head, lines, resolve);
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

  return {
    items,
    initial,
    defaultMarginPct,
    categories,
    draftKey,
    state,
    action,
    pending,
    head,
    setHead,
    lines,
    setLines,
    steps,
    setSteps,
    effectiveFrom,
    setEffectiveFrom,
    extra,
    setExtra,
    allowedSubs,
    resolve,
    setContents,
    contentOf,
    unitsFor,
    update,
    add,
    preview,
    shares,
    margin,
    suggestion,
    derived,
    total,
    unchecked,
    toggle,
    payload,
    onSubmit,
    moveStep,
    draft,
    found,
  };
}
