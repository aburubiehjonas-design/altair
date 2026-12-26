"use server";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { revalidatePath } from "next/cache";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError, hasPermission, type AccessContext } from "@/lib/auth/permissions";
import { postingByCode } from "@/lib/compliance/postings";
import { ComplianceError } from "@/lib/services/compliance/compliance";
import {
  fillPostingFields,
  markPostingsPosted,
  postingRecordId,
  savePosting,
} from "@/lib/services/compliance/compliance-postings";
import { postingConcerned } from "@/lib/administratif/catalogue";
import { loadActivity } from "@/lib/services/administratif/administratif-board";
import { todayParis } from "@/lib/web/scope";
import type { FormState } from "@/components/ui/action-form";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");

/** Gérer la conformité : toutes les affiches ; gérer l'équipe : celles du personnel. Le service refuse le reste. */
const scopeOf = (ctx: AccessContext) => ({ rh: !hasPermission(ctx, "compliance.manage") });

/** Administratif › Affichage obligatoire : enregistre les champs d'une affiche. */
export async function saveRhPostingAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage();
  try {
    const fiche = await postingRecordId(s.ctx, str(f, "establishmentId"), str(f, "code"));
    const autre = await changedByOther(
      s.ctx,
      { entityType: "posting_record", entityId: fiche ?? "", action: "posting.save", label: "cette affiche" },
      f,
    );
    if (autre) return { status: "error", message: autre };
    const model = postingByCode(str(f, "code"));
    const values = Object.fromEntries((model?.fields ?? []).map((x) => [x.key, str(f, `v_${x.key}`)]));
    await savePosting(
      s.ctx,
      { establishmentId: str(f, "establishmentId"), code: str(f, "code"), values, location: str(f, "location") },
      undefined,
      scopeOf(s.ctx),
    );
  } catch (e) {
    if (e instanceof ComplianceError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[affichage]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
  revalidatePath("/administratif", "layout");
  return { status: "success", message: "Enregistré." };
}

/** « À compléter » : tous les champs manquants des affiches en un seul envoi (v0.409). Champs nommés p__<affiche>__<champ>. */
export async function fillRhPostingsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage();
  const entries = [...f.entries()].flatMap(([k, v]) => {
    const m = /^p__(\w+)__(\w+)$/.exec(k);
    return m ? [{ code: m[1]!, key: m[2]!, value: String(v) }] : [];
  });
  try {
    const { saved: n, kept } = await fillPostingFields(
      s.ctx,
      str(f, "establishmentId"),
      entries,
      undefined,
      scopeOf(s.ctx),
    );
    revalidatePath("/administratif", "layout");
    const other = kept.length
      ? `Déjà rempli par une autre personne, sa réponse est gardée : ${kept.join(", ")}. Pour la changer, ouvrez l'affiche.`
      : "";
    if (!n) return { status: "error", message: other };
    return {
      status: "success",
      message: [n > 1 ? `${n} affiches mises à jour.` : "Affiche mise à jour.", other].filter(Boolean).join(" "),
    };
  } catch (e) {
    if (e instanceof ComplianceError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[affichage]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
}

/** REG-008 : « C'est au mur » pour une affiche (champ code) ou toutes les affiches prêtes. */
export async function markRhPostedAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage();
  try {
    const est = str(f, "establishmentId");
    const activity = await loadActivity(s.ctx, est);
    const n = await markPostingsPosted(
      s.ctx,
      est,
      str(f, "code") || null,
      todayParis(),
      undefined,
      scopeOf(s.ctx),
      (code) => !postingConcerned(code, activity),
    );
    revalidatePath("/administratif", "layout");
    return { status: "success", message: n > 1 ? `${n} affiches notées au mur.` : "Notée au mur." };
  } catch (e) {
    if (e instanceof ComplianceError || e instanceof PermissionDeniedError)
      return { status: "error", message: e.message };
    console.error("[affichage]", e);
    return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
  }
}
