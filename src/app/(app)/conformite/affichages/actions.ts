"use server";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { postingByCode } from "@/lib/compliance/postings";
import { ComplianceError } from "@/lib/services/compliance/compliance";
import { savePosting, setPostingPhoto, validatePosting } from "@/lib/services/compliance/compliance-postings";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ComplianceError || e instanceof PermissionDeniedError)
    return { status: "error", message: e.message };
  console.error("[affichages]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}
const ok = (message: string): FormState => {
  revalidatePath("/conformite/affichages");
  return { status: "success", message };
};

export async function savePostingAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("compliance.manage");
  const model = postingByCode(str(f, "code"));
  const values = Object.fromEntries((model?.fields ?? []).map((x) => [x.key, str(f, `v_${x.key}`)]));
  try {
    await savePosting(s.ctx, {
      establishmentId: str(f, "establishmentId"),
      code: str(f, "code"),
      values,
      location: str(f, "location"),
      installedOn: str(f, "installedOn"),
    });
    return ok("Affiche enregistrée.");
  } catch (e) {
    return fail(e);
  }
}

export async function postingPhotoAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("compliance.manage");
  const file = f.get("photo");
  if (!(file instanceof File) || file.size === 0)
    return { status: "error", message: "Choisissez la photo de l'affiche installée." };
  try {
    await setPostingPhoto(s.ctx, str(f, "establishmentId"), str(f, "code"), new Uint8Array(await file.arrayBuffer()));
    return ok("Photo enregistrée.");
  } catch (e) {
    return fail(e);
  }
}

export async function validatePostingAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("compliance.manage");
  try {
    await validatePosting(s.ctx, str(f, "establishmentId"), str(f, "code"), s.user.displayName || s.user.email);
    return ok("Affiche validée.");
  } catch (e) {
    return fail(e);
  }
}
