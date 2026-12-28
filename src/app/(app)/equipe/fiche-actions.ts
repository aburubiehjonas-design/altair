"use server";
import { readShownAvailability } from "@/lib/team/availability";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import type { FormState } from "@/components/ui/action-form";
import {
  EmployeeFileError,
  addCoverage,
  addTransport,
  deleteCoverage,
  deleteTransport,
  endCoverage,
  endTransport,
  generateToEmployeeFiles,
  rectifyContract,
  saveAvailability,
  setManager,
} from "@/lib/services/team/employee-file";
import { HrDocumentError, DOC_OPTION_KEYS } from "@/lib/services/team/hr-documents";
import { SpaceError } from "@/lib/services/team/employee-commun";
import { SignatureError } from "@/lib/services/team/signatures-commun";
import { requestSignature } from "@/lib/services/team/signatures";
import { sendSheetWithContract } from "@/lib/services/administratif/administratif-postes";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { logged } from "@/lib/fallback";
import { HR_DOC_LABELS, type HrDocKind } from "@/lib/team/documents";
import { asForm } from "@/lib/web/action-args";
import { connu } from "@/lib/format/dictionnaire";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError)
    return { status: "error", message: [...new Set(e.issues.map((i) => i.message))].slice(0, 3).join(" · ") };
  if (
    e instanceof EmployeeFileError ||
    e instanceof PermissionDeniedError ||
    e instanceof HrDocumentError ||
    e instanceof SpaceError ||
    e instanceof SignatureError
  )
    return { status: "error", message: e.message };
  console.error("[fiche salarié]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}
const back = (id: string, tab: string, extra = "") => `/equipe/${id}?onglet=${tab}${extra}`;

export async function setManagerAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const id = str(f, "employeeId");
  try {
    await setManager(s.ctx, id, str(f, "managerId") || null);
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/equipe/${id}`);
  return { status: "success", message: "Responsable hiérarchique enregistré." };
}

export async function saveAvailabilityAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const id = str(f, "employeeId");
  const days = [1, 2, 3, 4, 5, 6, 7].map((w) => ({
    weekday: w,
    status: str(f, `s${w}`) as "disponible",
    fromTime: str(f, `from${w}`),
    toTime: str(f, `to${w}`),
    note: str(f, `note${w}`),
  }));
  try {
    await saveAvailability(s.ctx, id, days, undefined, readShownAvailability(f.get("avant")));
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/equipe/${id}`);
  redirect(back(id, "temps", "&ok=disponibilites"));
}

export async function rectifyContractAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const id = str(f, "employeeId");
  let resend = "";
  const autre = await changedByOther(
    s.ctx,
    {
      entityType: "employee_contract",
      entityId: str(f, "contractId"),
      action: ["contract.rectify", "contract.correct"],
    },
    f,
  );
  if (autre) return { status: "error", message: autre };
  try {
    const row = await rectifyContract(s.ctx, str(f, "contractId"), {
      position: str(f, "position"),
      level: str(f, "level"),
      step: str(f, "step"),
      category: str(f, "category"),
      mealBenefit: str(f, "mealBenefit"),
      timeMeasure: str(f, "timeMeasure") === "jours" ? "jours" : "heures",
      cddReason: str(f, "cddReason"),
      replacedPerson: str(f, "replacedPerson"),
      reason: str(f, "reason"),
      ...Object.fromEntries(
        (["partTimeSchedule", "internTutor", "internPlace"] as const)
          .filter((k) => f.has(k))
          .map((k) => [k, str(f, k)]),
      ),
    });
    if (row.signaturesCancelled) resend = "&signature=annulee";
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/equipe/${id}`);
  redirect(back(id, "contrats", `&ok=rectifie${resend}`));
}

export async function addCoverageAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const id = str(f, "employeeId");
  try {
    await addCoverage(s.ctx, id, {
      kind: str(f, "kind") === "dispense" ? "dispense" : "adhesion",
      contractId: str(f, "contractId"),
      insurer: str(f, "insurer"),
      employerShare: str(f, "employerShare"),
      employeeShare: str(f, "employeeShare"),
      dispenseReason: str(f, "dispenseReason"),
      startDate: str(f, "startDate"),
      endDate: str(f, "endDate"),
      note: str(f, "note"),
    });
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/equipe/${id}`);
  redirect(back(id, "contrats", "&ok=mutuelle#mutuelle"));
}

export async function endCoverageAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  let id: string;
  try {
    id = await endCoverage(s.ctx, str(f, "id"), str(f, "lastDay"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/equipe/${id}`);
  return { status: "success", message: "Fin de couverture enregistrée." };
}

export async function deleteCoverageAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  let id: string;
  try {
    id = await deleteCoverage(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/equipe/${id}`);
  return { status: "success", message: "Ligne supprimée." };
}

export async function addTransportAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const id = str(f, "employeeId");
  try {
    await addTransport(s.ctx, id, {
      kind: str(f, "kind"),
      label: str(f, "label"),
      monthlyAmount: str(f, "monthlyAmount"),
      startDate: str(f, "startDate"),
      endDate: str(f, "endDate"),
    });
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/equipe/${id}`);
  redirect(back(id, "contrats", "&ok=transport#transport"));
}

export async function endTransportAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  let id: string;
  try {
    id = await endTransport(s.ctx, str(f, "id"), str(f, "lastDay"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/equipe/${id}`);
  return { status: "success", message: "Fin de l'indemnité enregistrée. Les mois passés sont gardés." };
}

export async function deleteTransportAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  let id: string;
  try {
    id = await deleteTransport(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/equipe/${id}`);
  return { status: "success", message: "Indemnité supprimée." };
}

/** « Générer un document » : modèle + contrat choisis, PDF rangé dans le dossier du salarié sous le nom indiqué. */
export async function generateDocumentAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const id = str(f, "employeeId");
  const [kind, modelContract] = str(f, "model").split("~") as [HrDocKind, string | undefined];
  if (!connu(HR_DOC_LABELS, kind)) return { status: "error", message: "Choisissez un modèle." };
  const options = Object.fromEntries(DOC_OPTION_KEYS.map((k) => [k, f.get(k) ? String(f.get(k)) : undefined]));
  if (str(f, "intent") === "signer") {
    // « Envoyer pour signature » depuis la même fenêtre : le document part par e-mail ; l'exemplaire signé sera rangé dans le dossier.
    try {
      await requestSignature(s.ctx, id, kind, modelContract || null, options);
    } catch (e) {
      return fail(e);
    }
    // La fiche du poste part à signer avec le contrat d'embauche (v0.801) ou l'avenant qui change de poste (C05-103) ;
    // sans fiche, rien ne change.
    if (kind === "contrat" || kind === "avenant")
      await sendSheetWithContract(s.ctx, id, undefined, modelContract || null).catch(
        logged("fiche-de-poste-embauche", null),
      );
    deliverAfterResponse(s.ctx.organizationId);
    revalidatePath(`/equipe/${id}`);
    redirect(back(id, "documents", "&signature=envoyee#signatures"));
  }
  try {
    await generateToEmployeeFiles(s.ctx, id, {
      kind,
      contractId: modelContract || str(f, "contractId") || null,
      title: str(f, "title"),
      category: str(f, "category") || null,
      options,
      visibleToEmployee: f.get("visible") === "on",
    });
  } catch (e) {
    return fail(e);
  }
  revalidatePath(`/equipe/${id}`);
  redirect(back(id, "documents", "&ok=genere"));
}
