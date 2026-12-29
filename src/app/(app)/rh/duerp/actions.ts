"use server";
import { revalidatePath } from "next/cache";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { ComplianceError } from "@/lib/services/compliance/compliance";
import {
  archiveDuerpRisk,
  archiveDuerpUnit,
  completeDuerpAction,
  restoreDuerpRisk,
  restoreDuerpUnit,
  saveDuerpRisk,
  saveDuerpUnit,
} from "@/lib/services/compliance/compliance-duerp-saisie";
import { copyDuerp, loadDuerpTemplate } from "@/lib/services/compliance/compliance-duerp-modele";
import { markDuerpSent } from "@/lib/services/compliance/compliance-duerp";
import { publishDuerp } from "@/lib/services/compliance/compliance-duerp-versions";
import type { FormState } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";
import { asForm } from "@/lib/web/action-args";
import { changedByOther } from "@/lib/services/core/edit-conflict";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (e instanceof ComplianceError || e instanceof PermissionDeniedError)
    return { status: "error", message: e.message };
  console.error("[duerp]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}
const ok = (message: string): FormState => {
  revalidatePath("/rh/duerp");
  // La pièce « Document unique » des contrôles suit la même version.
  revalidatePath("/administratif", "layout");
  return { status: "success", message };
};

export async function loadTemplateAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("compliance.manage");
  try {
    const r = await loadDuerpTemplate(s.ctx, str(f, "establishmentId"), undefined, f.getAll("units").map(String));
    return ok(`Modèle chargé : ${pluriel(r.units, "unité")} et ${pluriel(r.risks, "risque")} à évaluer.`);
  } catch (e) {
    return fail(e);
  }
}

/** Unités et risques d'un autre restaurant, sans ses notes ni ses mesures (C06-196). */
export async function copyDuerpAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("compliance.manage");
  try {
    const r = await copyDuerp(s.ctx, str(f, "from"), str(f, "establishmentId"));
    return ok(`Repris : ${pluriel(r.units, "unité")} et ${pluriel(r.risks, "risque")} à évaluer ici.`);
  } catch (e) {
    return fail(e);
  }
}

export async function saveUnitAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("compliance.manage");
  try {
    const other = await changedByOther(
      s.ctx,
      { entityType: "duerp_unit", entityId: str(f, "id"), action: "duerp.unit_update" },
      f,
    );
    if (other) return { status: "error", message: other };
    await saveDuerpUnit(s.ctx, {
      establishmentId: str(f, "establishmentId"),
      id: str(f, "id") || null,
      name: str(f, "name"),
      description: str(f, "description"),
      headcount: str(f, "headcount"),
    });
    return ok("Unité de travail enregistrée.");
  } catch (e) {
    return fail(e);
  }
}

export async function archiveUnitAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("compliance.manage");
  try {
    await archiveDuerpUnit(s.ctx, str(f, "id"));
    return ok("Unité supprimée du brouillon (les versions publiées restent intactes).");
  } catch (e) {
    return fail(e);
  }
}

export async function saveRiskAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("compliance.manage");
  try {
    const other = await changedByOther(
      s.ctx,
      { entityType: "duerp_risk", entityId: str(f, "id"), action: "duerp.risk_update" },
      f,
    );
    if (other) return { status: "error", message: other };
    const { reopened } = await saveDuerpRisk(s.ctx, {
      unitId: str(f, "unitId"),
      id: str(f, "id") || null,
      hazard: str(f, "hazard"),
      situation: str(f, "situation"),
      existingMeasures: str(f, "existingMeasures"),
      gravity: str(f, "gravity"),
      probability: str(f, "probability"),
      plannedAction: str(f, "plannedAction"),
      actionOwner: str(f, "actionOwner"),
      actionDue: str(f, "actionDue"),
      actionStatus: str(f, "actionStatus"),
    });
    return ok(
      reopened
        ? "Risque enregistré. La nouvelle action est notée « À faire » : l'ancienne était terminée."
        : "Risque enregistré.",
    );
  } catch (e) {
    return fail(e);
  }
}

export async function archiveRiskAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("compliance.manage");
  try {
    await archiveDuerpRisk(s.ctx, str(f, "id"));
    return ok("Risque retiré du brouillon.");
  } catch (e) {
    return fail(e);
  }
}

export async function restoreRiskAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("compliance.manage");
  try {
    await restoreDuerpRisk(s.ctx, str(f, "id"));
    return ok("Risque remis dans le brouillon.");
  } catch (e) {
    return fail(e);
  }
}

export async function restoreUnitAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("compliance.manage");
  try {
    await restoreDuerpUnit(s.ctx, str(f, "id"));
    return ok("Unité remise dans le brouillon, avec ses risques.");
  } catch (e) {
    return fail(e);
  }
}

export async function completeAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("compliance.manage");
  try {
    await completeDuerpAction(s.ctx, str(f, "id"));
    return ok(
      "Action terminée, ajoutée aux mesures existantes. Le danger a baissé ? Revoyez la note du risque, puis publiez.",
    );
  } catch (e) {
    return fail(e);
  }
}

export async function publishAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("compliance.manage");
  try {
    const v = await publishDuerp(s.ctx, str(f, "establishmentId"), {
      note: str(f, "note"),
      authorName: s.user.displayName || s.user.email,
    });
    return ok(`Version ${v.versionNo} publiée et figée.`);
  } catch (e) {
    return fail(e);
  }
}

/** « C'est envoyé » au service de santé au travail ; `sent` vaut « non » pour l'annuler. */
export async function duerpSentAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("compliance.manage");
  try {
    const sent = str(f, "sent") !== "non";
    await markDuerpSent(s.ctx, str(f, "id"), sent);
    return ok(sent ? "Noté : version envoyée au service de santé au travail." : "Envoi annulé.");
  } catch (e) {
    return fail(e);
  }
}
