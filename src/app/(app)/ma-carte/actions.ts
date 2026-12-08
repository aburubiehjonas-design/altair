"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { MenuCardError, archiveMenuCard, duplicateMenuCard, saveMenuCard, uploadMenuCard } from "@/lib/services/menu-cards";
import type { CardEdits } from "@/lib/carte/rules";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof MenuCardError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[ma-carte]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}

/** Dépôt du PDF de la carte : lecture page par page, puis ouverture de l'éditeur. */
export async function uploadMenuCardAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  const file = f.get("pdf");
  if (!(file instanceof File) || !file.size) return { status: "error", message: "Choisissez le PDF de votre carte." };
  let id: string;
  try {
    id = await uploadMenuCard(s.ctx, { establishmentId: str(f, "establishmentId"), fileName: file.name, bytes: new Uint8Array(await file.arrayBuffer()), title: str(f, "title"), season: str(f, "season") });
  } catch (e) { return fail(e); }
  revalidatePath("/ma-carte");
  redirect(`/ma-carte/${id}`);
}

/** Appelée par l'éditeur : textes modifiés, titre et saison. */
export async function saveMenuCardAction(id: string, input: { edits: CardEdits; title: string; season: string }): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try { await saveMenuCard(s.ctx, id, input); } catch (e) { return fail(e); }
  revalidatePath("/ma-carte");
  revalidatePath(`/ma-carte/${id}`);
  return { status: "success", message: "Carte enregistrée." };
}

export async function duplicateMenuCardAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  let id: string;
  try { id = await duplicateMenuCard(s.ctx, str(f, "id"), { season: str(f, "season") || undefined, title: str(f, "title") }); } catch (e) { return fail(e); }
  revalidatePath("/ma-carte");
  redirect(`/ma-carte/${id}`);
}

export async function archiveMenuCardAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try { await archiveMenuCard(s.ctx, str(f, "id")); } catch (e) { return fail(e); }
  revalidatePath("/ma-carte");
  redirect("/ma-carte");
}
