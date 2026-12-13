"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { StudioError, deleteVisual, duplicateVisual, saveBrand, saveVisual } from "@/lib/services/studio";
import type { FormState } from "@/components/ui/action-form";

export type StudioState = FormState;
const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError) return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof StudioError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  if (e instanceof SyntaxError) return { status: "error", message: "Saisie illisible : rechargez la page." };
  console.error("[studio]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}
async function fileBytes(f: FormData, k: string) {
  const file = f.get(k);
  return file instanceof File && file.size > 0 ? new Uint8Array(await file.arrayBuffer()) : undefined;
}

export async function saveVisualAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  let id: string;
  let created = false;
  try {
    const p = JSON.parse(str(f, "payload")) as { id?: string | null; establishmentId: string; template: string; format: string; content: unknown; caption?: string | null };
    const photo = str(f, "removePhoto") === "1" ? "remove" as const : await fileBytes(f, "photo");
    created = !p.id;
    id = await saveVisual(s.ctx, { ...p, photo });
  } catch (e) { return fail(e); }
  revalidatePath("/studio", "layout");
  if (created) redirect(`/studio/${id}?ok=1`);
  return { status: "success", message: "Visuel enregistré." };
}

export async function duplicateVisualAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  let id: string;
  try { id = await duplicateVisual(s.ctx, str(f, "id")); } catch (e) { return fail(e); }
  revalidatePath("/studio", "layout");
  redirect(`/studio/${id}`);
}

export async function deleteVisualAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try { await deleteVisual(s.ctx, str(f, "id")); } catch (e) { return fail(e); }
  revalidatePath("/studio", "layout");
  redirect("/studio");
}

export async function saveBrandAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try {
    const logo = str(f, "removeLogo") === "1" ? "remove" as const : await fileBytes(f, "logo");
    await saveBrand(s.ctx, str(f, "establishmentId"), {
      displayName: str(f, "displayName"), handle: str(f, "handle"), contact: str(f, "contact"),
      background: str(f, "background"), primary: str(f, "primary"), text: str(f, "text"), font: str(f, "font"),
      posterFont: str(f, "posterFont"), posterFontTitre: str(f, "posterFontTitre"),
    }, logo);
  } catch (e) { return fail(e); }
  // v0.383 : la charte sert aussi aux affiches, à la carte et aux actualités Google.
  for (const path of ["/studio", "/affichage", "/ma-carte", "/reputation"]) revalidatePath(path, "layout");
  return { status: "success", message: "Charte enregistrée." };
}
