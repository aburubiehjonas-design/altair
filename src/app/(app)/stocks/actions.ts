"use server";
import { quietAction } from "@/lib/actions/quiet";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { FinancialInputError } from "@/lib/finance";
import {
  StockError, createInventory, deleteDraftInventory, duplicateRecipe, saveInventoryCounts, saveRecipe, setRecipeArchived, validateInventory, type RecipeInput,
} from "@/lib/services/stock";
import { ValuationError, setValuationMethod } from "@/lib/services/valuation";

export type StockState = { status: "idle" | "success" | "error"; message: string | null };

function toError(e: unknown, scope: string): StockState {
  if (e instanceof ZodError) return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof StockError || e instanceof ValuationError || e instanceof FinancialInputError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error(`[${scope}]`, e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}

export async function createInventoryAction(_p: StockState, f: FormData): Promise<StockState> {
  const s = await requirePage("stock.manage");
  let id: string;
  try {
    id = (await createInventory(s.ctx, { establishmentId: String(f.get("establishmentId") ?? ""), countDate: String(f.get("countDate") ?? ""), label: String(f.get("label") ?? "") })).id;
  } catch (e) { return toError(e, "stocks"); }
  redirect(`/stocks/inventaires/${id}`);
}

export async function saveCountsAction(_p: StockState, f: FormData): Promise<StockState> {
  const s = await requirePage("stock.manage");
  const id = String(f.get("id") ?? "");
  const counts = [...f.entries()].filter(([k]) => k.startsWith("q:")).map(([k, v]) => ({ itemId: k.slice(2), quantity: String(v) }));
  try {
    const n = await saveInventoryCounts(s.ctx, id, counts);
    if (f.get("intent") === "validate") {
      const total = await validateInventory(s.ctx, id);
      revalidatePath("/stocks", "layout");
      return { status: "success", message: `Inventaire validé : ${n} article(s), valeur ${total.toFixed().replace(".", ",")} € HT.` };
    }
    revalidatePath(`/stocks/inventaires/${id}`);
    return { status: "success", message: `Brouillon enregistré : ${n} article(s) compté(s).` };
  } catch (e) { return toError(e, "stocks"); }
}

export async function deleteDraftAction(f: FormData): Promise<void> {
  return quietAction("deleteDraftAction", async () => {
    const s = await requirePage("stock.manage");
    await deleteDraftInventory(s.ctx, String(f.get("id") ?? ""));
    revalidatePath("/stocks", "layout");
    redirect("/stocks/inventaires");
  });
}

export async function saveRecipeAction(_p: StockState, f: FormData): Promise<StockState> {
  const s = await requirePage("recipes.manage");
  const id = String(f.get("id") ?? "") || null;
  let payload: RecipeInput;
  try { payload = JSON.parse(String(f.get("payload") ?? "{}")) as RecipeInput; } catch { return { status: "error", message: "Formulaire illisible : rechargez la page." }; }
  let saved: string;
  try { saved = (await saveRecipe(s.ctx, id, payload)).id; } catch (e) { return toError(e, "menus"); }
  revalidatePath("/menus", "layout");
  if (!id) redirect(`/menus/${saved}?cree=1`);
  return { status: "success", message: "Fiche technique enregistrée." };
}

export async function archiveRecipeAction(f: FormData): Promise<void> {
  return quietAction("archiveRecipeAction", async () => {
    const s = await requirePage("recipes.manage");
    await setRecipeArchived(s.ctx, String(f.get("id") ?? ""), f.get("archived") === "1");
    revalidatePath("/menus", "layout");
  });
}

export async function duplicateRecipeAction(f: FormData): Promise<void> {
  return quietAction("duplicateRecipeAction", async () => {
    const s = await requirePage("recipes.manage");
    const copy = await duplicateRecipe(s.ctx, String(f.get("id") ?? ""));
    revalidatePath("/menus", "layout");
    redirect(`/menus/${copy.id}?copie=1`);
  });
}

export async function setValuationAction(_p: StockState, f: FormData): Promise<StockState> {
  const s = await requirePage("structure.manage");
  try { await setValuationMethod(s.ctx, String(f.get("method") ?? "")); } catch (e) { return toError(e, "valorisation"); }
  revalidatePath("/stocks", "layout");
  revalidatePath("/");
  return { status: "success", message: "Méthode de valorisation enregistrée. Les inventaires déjà validés gardent leur valeur." };
}
