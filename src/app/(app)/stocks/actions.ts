"use server";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { quietAction } from "@/lib/actions/quiet";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { FinancialInputError } from "@/lib/finance";
import { StockError } from "@/lib/services/purchasing/stock-commun";
import {
  countsAlreadyValidated,
  createInventory,
  deleteDraftInventory,
  inventoryCounts,
  saveInventoryCounts,
  validateInventory,
} from "@/lib/services/purchasing/stock";
import { duplicateRecipe, saveRecipe, setRecipeArchived } from "@/lib/services/purchasing/recipes";
import { type RecipeInput } from "@/lib/services/purchasing/recipes-commun";
import { ValuationError, setValuationMethod } from "@/lib/services/purchasing/valuation";
import { MediaError, setRecipePhoto } from "@/lib/services/marketing/media";
import { RecipeCategoryError } from "@/lib/services/purchasing/recipe-categories";
import { fillProductZones } from "@/lib/services/purchasing/products";
import { octetsRecus } from "@/lib/services/core/fichiers-recus";
import { pluriel } from "@/lib/format/pluriel";
import { asForm, asText } from "@/lib/web/action-args";
import { logged } from "@/lib/fallback";

export type StockState = { status: "idle" | "success" | "error"; message: string | null };

function toError(e: unknown, scope: string): StockState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (
    e instanceof StockError ||
    e instanceof ValuationError ||
    e instanceof FinancialInputError ||
    e instanceof PermissionDeniedError ||
    e instanceof RecipeCategoryError
  )
    return { status: "error", message: e.message };
  console.error(`[${scope}]`, e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}

export async function createInventoryAction(_p: StockState, f: FormData): Promise<StockState> {
  f = asForm(f);
  const s = await requirePage("stock.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    let id: string;
    try {
      id = (
        await createInventory(s.ctx, {
          establishmentId: String(f.get("establishmentId") ?? ""),
          countDate: String(f.get("countDate") ?? ""),
          label: String(f.get("label") ?? ""),
        })
      ).id;
    } catch (e) {
      return toError(e, "stocks");
    }
    // Le bouton retour montre la liste gardée par le navigateur : sans ceci, elle ignore ce qui vient d'être créé (C11-165).
    revalidatePath("/stocks", "layout");
    redirect(`/stocks/inventaires/${id}`);
  });
}

export async function saveCountsAction(_p: StockState, f: FormData): Promise<StockState> {
  f = asForm(f);
  const s = await requirePage("stock.manage");
  const id = String(f.get("id") ?? "");
  const counts = [...f.entries()]
    .filter(([k]) => k.startsWith("q:"))
    .map(([k, v]) => ({
      itemId: k.slice(2),
      quantity: String(v),
      unit: String(f.get(`u:${k.slice(2)}`) ?? "") || undefined,
    }));
  try {
    const n = await saveInventoryCounts(s.ctx, id, counts, undefined, { merge: true });
    // Zone choisie en haut du comptage : confort, une erreur ne bloque pas l'inventaire.
    const zone = String(f.get("zone") ?? "");
    if (zone)
      await fillProductZones(
        s.ctx,
        counts.filter((c) => c.quantity.trim()).map((c) => c.itemId),
        zone,
      ).catch(logged("zone produit", 0));
    if (f.get("intent") === "validate") {
      const total = await validateInventory(s.ctx, id);
      revalidatePath("/stocks", "layout");
      return {
        status: "success",
        message: `Inventaire validé : ${pluriel(n, "article")}, valeur ${total.toFixed().replace(".", ",")} € HT.`,
      };
    }
    revalidatePath(`/stocks/inventaires/${id}`);
    return { status: "success", message: `Brouillon enregistré : ${pluriel(n, "article compté")}.` };
  } catch (e) {
    // Renvoi d'un comptage déjà validé (la réponse s'était perdue) : c'est fait, pas un refus.
    const n =
      e instanceof StockError
        ? await countsAlreadyValidated(s.ctx, id, counts).catch(logged("inventaire", null))
        : null;
    if (n === null) return toError(e, "stocks");
    revalidatePath("/stocks", "layout");
    return { status: "success", message: `Inventaire validé : ${pluriel(n, "article")}.` };
  }
}

/** Comptage à plusieurs : relu toutes les 20 secondes par l'écran ouvert. `null` : lecture impossible, on réessaiera. */
export async function teamCountsAction(id: string): Promise<Awaited<ReturnType<typeof inventoryCounts>>> {
  id = asText(id);
  const s = await requirePage("stock.view");
  return inventoryCounts(s.ctx, id).catch(logged("comptage partagé", null));
}

export async function deleteDraftAction(f: FormData): Promise<void> {
  f = asForm(f);
  return quietAction("deleteDraftAction", async () => {
    const s = await requirePage("stock.manage");
    await deleteDraftInventory(s.ctx, String(f.get("id") ?? ""));
    revalidatePath("/stocks", "layout");
    redirect("/stocks/inventaires");
  });
}

export async function saveRecipeAction(_p: StockState, f: FormData): Promise<StockState> {
  f = asForm(f);
  const s = await requirePage("recipes.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    const id = String(f.get("id") ?? "") || null;
    let payload: RecipeInput;
    try {
      payload = JSON.parse(String(f.get("payload") ?? "{}")) as RecipeInput;
    } catch {
      return { status: "error", message: "Formulaire illisible : rechargez la page." };
    }
    let saved: string;
    try {
      const other = await changedByOther(
        s.ctx,
        { entityType: "recipe", entityId: id ?? "", action: "recipe.update" },
        f,
      );
      if (other) return { status: "error", message: other };
      saved = (await saveRecipe(s.ctx, id, payload)).id;
    } catch (e) {
      return toError(e, "menus");
    }
    // Photo du plat choisie dans le formulaire (v0.221) : la fiche est déjà enregistrée, une photo refusée ne la bloque pas.
    const photo = f.get("photo");
    let photoError: string | null = null;
    if (photo instanceof File && photo.size > 0) {
      try {
        await setRecipePhoto(s.ctx, saved, await octetsRecus(photo));
      } catch (e) {
        photoError = e instanceof MediaError ? e.message : "la photo n'a pas été enregistrée";
        if (!(e instanceof MediaError)) console.error("[fiche-photo]", e);
      }
    }
    revalidatePath("/menus", "layout");
    if (!id) redirect(`/menus/${saved}?cree=1${photoError ? "&photo=erreur" : ""}`);
    if (photoError)
      return { status: "error", message: `Fiche technique enregistrée, mais photo refusée : ${photoError}` };
    // A-07 (audit Achats 14/12) : après modification, retour à la fiche en lecture.
    redirect(`/menus/${saved}?enregistree=1`);
  });
}

export async function archiveRecipeAction(f: FormData): Promise<void> {
  f = asForm(f);
  return quietAction("archiveRecipeAction", async () => {
    const s = await requirePage("recipes.manage");
    await setRecipeArchived(s.ctx, String(f.get("id") ?? ""), f.get("archived") === "1");
    revalidatePath("/menus", "layout");
  });
}

export async function duplicateRecipeAction(f: FormData): Promise<void> {
  f = asForm(f);
  return quietAction("duplicateRecipeAction", async () => {
    const s = await requirePage("recipes.manage");
    const copy = await duplicateRecipe(s.ctx, String(f.get("id") ?? ""));
    revalidatePath("/menus", "layout");
    redirect(`/menus/${copy.id}?copie=1`);
  });
}

export async function setValuationAction(_p: StockState, f: FormData): Promise<StockState> {
  f = asForm(f);
  const s = await requirePage("structure.manage");
  try {
    await setValuationMethod(s.ctx, String(f.get("method") ?? ""));
  } catch (e) {
    return toError(e, "valorisation");
  }
  revalidatePath("/stocks", "layout");
  revalidatePath("/");
  return {
    status: "success",
    message: "Méthode de valorisation enregistrée. Les inventaires déjà validés gardent leur valeur.",
  };
}
