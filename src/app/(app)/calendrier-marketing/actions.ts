"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { CalendarError, archiveEvent, createEvent, prepareEvent, setAutoMoments } from "@/lib/services/marketing-calendar";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const PATH = "/calendrier-marketing";
function fail(e: unknown): FormState {
  if (e instanceof CalendarError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[calendrier marketing]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}

export async function createEventAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try {
    // Formulaire complet : cases à cocher ; bouton « Ajouter » d'un moment : tout est voulu.
    const full = f.get("full") === "1";
    await createEvent(s.ctx, {
      establishmentId: str(f, "establishmentId"), kind: str(f, "kind"), date: str(f, "date"), time: str(f, "time"), endDate: str(f, "endDate"),
      title: str(f, "title"), detail: str(f, "detail"), offer: str(f, "offer"), leadDays: str(f, "leadDays"), menuCardId: str(f, "menuCardId"),
      poster: full ? f.get("poster") === "on" : true, social: full ? f.get("social") === "on" : true, google: full ? f.get("google") === "on" : true,
    });
  } catch (e) { return fail(e); }
  revalidatePath(PATH);
  return { status: "success", message: "Ajouté." };
}

export async function prepareEventAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try { await prepareEvent(s.ctx, str(f, "id")); } catch (e) { return fail(e); }
  revalidatePath(PATH);
  return { status: "success", message: "Prêt." };
}

export async function archiveEventAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try { await archiveEvent(s.ctx, str(f, "id")); } catch (e) { return fail(e); }
  revalidatePath(PATH);
  return { status: "success", message: "Retiré." };
}

export async function autoMomentsAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("marketing.manage");
  try { await setAutoMoments(s.ctx, str(f, "establishmentId"), f.get("on") === "1"); } catch (e) { return fail(e); }
  revalidatePath(PATH);
  return { status: "success", message: f.get("on") === "1" ? "Automatique activé." : "Automatique désactivé." };
}
