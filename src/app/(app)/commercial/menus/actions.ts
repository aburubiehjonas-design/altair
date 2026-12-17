"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { todayParis } from "@/lib/web/scope";
import { LeadError } from "@/lib/services/marketing/commercial";
import {
  SetMenuError,
  chooseLeadMenu,
  deleteSetMenu,
  saveSetMenu,
  type SetMenuInput,
} from "@/lib/services/purchasing/set-menus";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof SetMenuError || e instanceof LeadError || e instanceof PermissionDeniedError)
    return { status: "error", message: e.message };
  if (e instanceof SyntaxError) return { status: "error", message: "Formulaire illisible : rechargez la page." };
  console.error("[menus prédéfinis]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}
const refresh = () => revalidatePath("/commercial", "layout");

export async function saveSetMenuAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("quotes.manage");
  const id = str(f, "id") || null;
  try {
    await saveSetMenu(s.ctx, id, JSON.parse(str(f, "payload")) as SetMenuInput);
  } catch (e) {
    return fail(e);
  }
  refresh();
  redirect("/commercial/menus");
}

export async function deleteSetMenuAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("quotes.manage");
  try {
    await deleteSetMenu(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  refresh();
  redirect("/commercial/menus");
}

export async function chooseLeadMenuAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("quotes.manage");
  try {
    await chooseLeadMenu(s.ctx, str(f, "leadId"), str(f, "menuId") || null, todayParis());
  } catch (e) {
    return fail(e);
  }
  refresh();
  return {
    status: "success",
    message: str(f, "menuId") ? "Menu retenu : « Créer le devis » le reprend." : "Menu retiré.",
  };
}
