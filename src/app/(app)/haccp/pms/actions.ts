"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { HaccpError } from "@/lib/haccp/errors";
import { savePmsSettings, validatePms } from "@/lib/services/haccp/haccp-pms";

export type PmsFormState = { status: "idle" | "success" | "error"; message: string | null };
const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): PmsFormState {
  if (e instanceof ZodError) return { status: "error", message: e.issues[0]?.message ?? "Saisie invalide." };
  if (e instanceof HaccpError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[haccp pms]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}

/** Réglages du plan : responsable, activité, eau, déchets. */
export async function savePmsSettingsAction(_p: PmsFormState, f: FormData): Promise<PmsFormState> {
  const s = await requirePage("haccp.manage");
  try {
    await savePmsSettings(s.ctx, {
      establishmentId: str(f, "establishmentId"),
      responsibleName: str(f, "responsibleName"),
      onSite: str(f, "onSite"),
      takeaway: str(f, "takeaway"),
      delivery: str(f, "delivery"),
      waterSource: str(f, "waterSource"),
      waterNote: str(f, "waterNote"),
      wasteNote: str(f, "wasteNote"),
    } as Parameters<typeof savePmsSettings>[1]);
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/haccp/pms");
  return { status: "success", message: "Réglages enregistrés : le plan est à jour." };
}

/** Validation du plan tel qu'il est affiché. */
export async function validatePmsAction(_p: PmsFormState, f: FormData): Promise<PmsFormState> {
  const s = await requirePage("haccp.manage");
  try {
    const r = await validatePms(s.ctx, str(f, "establishmentId"), s.user.displayName || s.user.email);
    revalidatePath("/haccp/pms");
    return {
      status: "success",
      message: r.missing
        ? `Plan validé (version ${r.version}). Il reste ${r.missing} donnée${r.missing > 1 ? "s" : ""} manquante${r.missing > 1 ? "s" : ""} à compléter.`
        : `Plan validé (version ${r.version}).`,
    };
  } catch (e) {
    return fail(e);
  }
}
