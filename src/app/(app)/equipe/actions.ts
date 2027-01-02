"use server";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { DomainError } from "@/lib/errors";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { champsInchanges } from "@/lib/web/saisie-fusion";
import { changedByOther } from "@/lib/services/core/edit-conflict";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { hasPermission } from "@/lib/auth/permissions";
import { checkContractYear } from "@/lib/services/team/team-commun";
import {
  addContract,
  correctContract,
  deleteContract,
  endContract,
  recordDpae,
} from "@/lib/services/team/team-contrats";
import { clearPlanningAfterExit } from "@/lib/services/team/planning-apres-depart";
import { PlanningError } from "@/lib/services/team/planning-commun";
import { createEmployee, updateEmployee } from "@/lib/services/team/team";
import { deleteEmployee, setEmployeeArchived, setEmployeePlanningHidden } from "@/lib/services/team/team-depart";
import { gearToReturn } from "@/lib/services/administratif/administratif-rendus";
import { logged } from "@/lib/fallback";
import { pluriel } from "@/lib/format/pluriel";
import type { FormState } from "@/components/ui/action-form";
import { employeeAccess, grantEmployeeAccess } from "@/lib/services/team/employee-acces";
import { SpaceError } from "@/lib/services/team/employee-commun";
import type { ExitOutcome } from "@/lib/services/team/employee-exit";
import { parseWorkPermitsField } from "@/lib/team/work-permits";
import { quickHire } from "@/lib/services/account/onboarding";
import {
  AddressDirectoryError,
  searchAddresses,
  type AddressKind,
  type AddressSuggestion,
} from "@/lib/structure/address-directory";
import { asForm, asText } from "@/lib/web/action-args";

export type ActionState = {
  status: "idle" | "success" | "error";
  message: string | null;
  fieldErrors: Record<string, string>;
};
const idle: ActionState = { status: "idle", message: null, fieldErrors: {} };

function toError(e: unknown): ActionState {
  if (e instanceof ZodError) {
    const fieldErrors: Record<string, string> = {};
    for (const i of e.issues) fieldErrors[i.path.join(".") || "form"] ??= i.message;
    return {
      status: "error",
      message:
        "Le formulaire contient des erreurs : " + [...new Set(Object.values(fieldErrors))].slice(0, 3).join(" · "),
      fieldErrors,
    };
  }
  if (e instanceof DomainError) return { status: "error", message: e.message, fieldErrors: {} };
  console.error("[equipe]", e);
  return {
    status: "error",
    message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant.",
    fieldErrors: {},
  };
}

const EMPLOYEE_FIELDS = [
  "establishmentId",
  "team",
  "gender",
  "firstName",
  "birthName",
  "lastName",
  "birthDate",
  "birthPlace",
  "birthCountry",
  "birthDepartment",
  "nationality",
  "familySituation",
  "workPermitType",
  "workPermitNumber",
  "workPermitExpiry",
  "email",
  "phone",
  "addressLine",
  "postalCode",
  "city",
  "emergencyContact",
  "emergencyPhone",
  "bic",
  "accountHolder",
  "disability",
  "medicalVisitDate",
  "reinforcedMedical",
  "notes",
] as const;
const CONTRACT_FIELDS = [
  "kind",
  "startDate",
  "endDate",
  "trialEndDate",
  "position",
  "level",
  "step",
  "category",
  "weeklyHours",
  "hourlyRateGross",
  "monthlyGross",
  "cddReason",
  "replacedPerson",
  "partTimeSchedule",
  "internTutor",
  "internPlace",
  "mealBenefit",
  "hireTime",
] as const;

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function employeeValues(f: FormData, prefix = "", sensitive = false) {
  const v: Record<string, unknown> = Object.fromEntries(EMPLOYEE_FIELDS.map((k) => [k, str(f, prefix + k)]));
  // Titre de séjour et dernière visite (ADR-095) : réservés à team.sensitive ; absents pour les autres rôles (valeurs conservées).
  if (!sensitive)
    for (const k of ["workPermitType", "workPermitNumber", "workPermitExpiry", "medicalVisitDate"] as const)
      delete v[k];
  // Prochaine visite médicale (ADR-095) : transmise seulement pour un rôle team.sensitive dont le formulaire affiche le champ ;
  // sinon la clé est absente et la date enregistrée reste inchangée.
  if (sensitive && f.has("medicalVisitNextDue")) v.medicalVisitNextDue = str(f, "medicalVisitNextDue");
  // Autorisations de travail (v0.322) : liste JSON du formulaire ; elle remplace les trois anciens champs, déduits côté service.
  const permits = sensitive ? parseWorkPermitsField(f.get("workPermits")) : undefined;
  if (permits !== undefined) {
    v.workPermits = permits;
    delete v.workPermitType;
    delete v.workPermitNumber;
    delete v.workPermitExpiry;
  }
  // Champs sensibles : absents du formulaire = inchangés ; case « effacer » = vidés.
  for (const k of ["socialSecurity", "iban"] as const) {
    const raw = f.get(k);
    if (f.get(`${k}Clear`) === "on") v[k] = "";
    else if (typeof raw === "string" && raw.trim()) v[k] = raw;
  }
  return v;
}
const contractValues = (f: FormData, prefix = "") =>
  Object.fromEntries(CONTRACT_FIELDS.map((k) => [k, str(f, prefix + k)])) as Record<string, string>;

export async function createEmployeeAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  let id: string;
  try {
    const withContract = f.get("withContract") === "on";
    id = (
      await createEmployee(s.ctx, {
        ...employeeValues(f, "", hasPermission(s.ctx, "team.sensitive")),
        ...(withContract ? { contract: contractValues(f, "c_") } : {}),
      } as never)
    ).id;
  } catch (e) {
    const r = toError(e);
    // Les erreurs du contrat initial portent le préfixe « contract. » : on les rattache aux champs c_*.
    r.fieldErrors = Object.fromEntries(
      Object.entries(r.fieldErrors).map(([k, m]) => [k.startsWith("contract.") ? "c_" + k.slice(9) : k, m]),
    );
    return r;
  }
  revalidatePath("/equipe");
  redirect(`/equipe/${id}?cree=1`);
}

/** Embauche en quelques champs (audit RH R-13) : salarié + contrat, accès Mon planning si un e-mail est donné. */
export async function quickHireAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  let target: string;
  try {
    const keys = [
      "establishmentId",
      "firstName",
      "birthName",
      "position",
      "kind",
      "startDate",
      "endDate",
      "weeklyHours",
      "hourlyRateGross",
      "email",
      "sendAccess",
    ] as const;
    const r = await quickHire(s.ctx, Object.fromEntries(keys.map((k) => [k, str(f, k)])) as never);
    const flag = !r.access
      ? "sans-acces"
      : r.access.error
        ? "acces-refuse"
        : r.access.emailed
          ? "invite"
          : r.access.invited
            ? "lien"
            : "compte";
    target = `/equipe/${r.employee.id}?embauche-rapide=${flag}`;
  } catch (e) {
    const r = toError(e);
    r.fieldErrors = Object.fromEntries(
      Object.entries(r.fieldErrors).map(([k, m]) => [k.startsWith("contract.") ? k.slice(9) : k, m]),
    );
    return r;
  }
  revalidatePath("/equipe");
  redirect(target);
}

export async function updateEmployeeAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  try {
    const other = await changedByOther(
      s.ctx,
      { entityType: "employee", entityId: str(f, "id"), action: "employee.update" },
      f,
    );
    if (other) return { ...idle, status: "error", message: other };
    const { movedAccess, movedSince, resent, weeksSent } = await updateEmployee(
      s.ctx,
      str(f, "id"),
      employeeValues(f, "", hasPermission(s.ctx, "team.sensitive")) as never,
      undefined,
      str(f, "etablissementVu") || null,
      champsInchanges(f),
    );
    if (resent || weeksSent) deliverAfterResponse(s.ctx.organizationId);
    revalidatePath("/equipe", "layout");
    return {
      ...idle,
      status: "success",
      message: `${
        movedAccess === null
          ? `Fiche salarié enregistrée.${movedSince ? " Son établissement a changé entre-temps : ce changement est gardé." : ""}`
          : `Fiche enregistrée. Mutation notée à la date du jour au registre du personnel.${movedAccess === "a_verifier" ? " Son accès à ALTAIR reste limité à l'ancien établissement : à changer dans Réglages › Équipe et accès." : ""}`
      }${resent ? ` Document à signer renvoyé à la nouvelle adresse (${resent}).` : ""}${weeksSent ? " Horaires publiés envoyés à la nouvelle adresse." : ""}`,
    };
  } catch (e) {
    return toError(e);
  }
}

export async function addContractAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const employeeId = str(f, "employeeId");
  let impact = "";
  // L'avenant reprend le contrat affiché : corrigé entre-temps par un collègue, il aurait repris les anciennes valeurs (C02-141).
  const other = await changedByOther(
    s.ctx,
    {
      entityType: "employee_contract",
      entityId: str(f, "amendsId"),
      action: ["contract.rectify", "contract.correct"],
      label: "ce contrat",
    },
    f,
  );
  if (other) return { ...idle, status: "error", message: other };
  try {
    checkContractYear({ startDate: str(f, "startDate"), endDate: str(f, "endDate") });
    const row = await addContract(s.ctx, employeeId, {
      ...contractValues(f),
      amendsId: str(f, "amendsId") || null,
      retroReason: str(f, "retroReason") || null,
      temporaryUntil: str(f, "temporaryUntil") || null,
      cancelExit: f.get("cancelExit") === "on",
    } as never);
    // Avenant rétroactif (FIN-013) : l'effet chiffré est affiché sur la fiche après redirection.
    if (row.retroImpact)
      impact = `&avenant=${encodeURIComponent([row.retroImpact.weeks, row.retroImpact.loadedDelta ?? row.retroImpact.grossDelta ?? "", row.retroImpact.loadedDelta ? "charge" : "brut"].join("~"))}`;
    // Son accès a été retiré à son départ et n'est pas rendu d'office : sans ce rappel, personne ne le rouvrait (tour 94).
    if (row.rehired) {
      const access = await employeeAccess(s.ctx, employeeId);
      const ferme = access.linked && !access.active;
      // Contrat déjà enregistré : un accès refusé (droits, compte ailleurs) se dit, il n'annule rien.
      const rouvert =
        ferme &&
        f.get("rouvrirAcces") === "on" &&
        (await grantEmployeeAccess(s.ctx, employeeId, undefined, ["planning"]).then(
          () => true,
          (e) => {
            if (!(e instanceof SpaceError) && !(e instanceof PermissionDeniedError))
              console.error("[équipe] accès rouvert à la réembauche", e);
            return false;
          },
        ));
      if (rouvert) deliverAfterResponse(s.ctx.organizationId);
      impact += `&ok=reembauche${rouvert ? "&acces=rouvert" : ferme ? "&acces=a-rouvrir" : ""}`;
    }
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/equipe", "layout");
  redirect(`/equipe/${employeeId}?onglet=contrats${impact}`);
}

/** Corriger un contrat ou un avenant saisi par erreur (v0.289) : dates comprises, tant qu'il n'est pas signé. */
export async function correctContractAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const employeeId = str(f, "employeeId");
  let resend = "";
  const other = await changedByOther(
    s.ctx,
    {
      entityType: "employee_contract",
      entityId: str(f, "correctId"),
      action: ["contract.rectify", "contract.correct"],
      label: "ce contrat",
    },
    f,
  );
  if (other) return { ...idle, status: "error", message: other };
  try {
    checkContractYear({ startDate: str(f, "startDate"), endDate: str(f, "endDate") });
    const row = await correctContract(s.ctx, str(f, "correctId"), {
      ...contractValues(f),
      reason: str(f, "correctReason") || null,
    } as never);
    if (row.signaturesCancelled) resend = "&signature=annulee";
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/equipe", "layout");
  redirect(`/equipe/${employeeId}?onglet=contrats&ok=corrige${resend}`);
}

/** Supprimer un contrat ou un avenant saisi par erreur (v0.289). */
export async function deleteContractAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const employeeId = str(f, "employeeId");
  try {
    await deleteContract(s.ctx, str(f, "contractId"), str(f, "reason"));
  } catch (e) {
    const r = toError(e);
    return { status: "error", message: r.message ?? "Erreur." };
  }
  revalidatePath("/equipe", "layout");
  redirect(`/equipe/${employeeId}?onglet=contrats&ok=supprime`);
}

/** Ce que la sortie a retiré (accès ALTAIR), en français simple. */
function exitMessage(o: ExitOutcome): string {
  const access =
    o.membership === "revoked"
      ? "Accès à ALTAIR retiré."
      : o.membership === "kept_owner"
        ? "Accès conservé : le propriétaire ne se retire pas ici."
        : o.membership === "kept_self"
          ? "Votre propre accès est conservé."
          : o.membership === "kept_admin"
            ? "Accès administrateur conservé : seul le propriétaire peut le retirer (Réglages › Équipe et accès)."
            : o.membership === "kept_role"
              ? "Accès conservé : votre rôle ne permet pas de retirer l'accès d'un membre de la direction (Réglages › Équipe et accès)."
              : o.membership === "kept_scope"
                ? "Accès conservé : ce membre a accès à des établissements hors de votre périmètre (Réglages › Équipe et accès)."
                : "";
  return access;
}

/** Planning d'après le dernier jour : shifts à pourvoir, absences retirées (tour 186). */
export async function clearPlanningAfterExitAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  try {
    const r = await clearPlanningAfterExit(s.ctx, str(f, "employeeId"));
    revalidatePath("/equipe", "layout");
    revalidatePath("/planning");
    const done = [
      r.shifts && pluriel(r.shifts, "shift à pourvoir", "shifts à pourvoir"),
      r.absences && pluriel(r.absences, "jour d'absence retiré", "jours d'absence retirés"),
    ].filter(Boolean);
    return {
      status: "success",
      message: [
        done.length ? `${done.join(", ")}.` : "Plus rien à libérer.",
        r.elsewhere
          ? `${pluriel(r.elsewhere, "shift reste", "shifts restent")} dans un restaurant que vous ne gérez pas : prévenez son responsable.`
          : "",
      ]
        .filter(Boolean)
        .join(" "),
    };
  } catch (e) {
    if (e instanceof PlanningError) return { status: "error", message: e.message };
    const { status, message } = toError(e);
    return { status, message };
  }
}

export async function endContractAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  try {
    checkContractYear({ endDate: str(f, "endDate") });
    const r = await endContract(s.ctx, str(f, "contractId"), {
      endDate: str(f, "endDate"),
      endReason: str(f, "endReason"),
    });
    // Le contrat est déjà terminé : cette lecture en échec ne doit pas faire croire le contraire.
    const gear = await gearToReturn(s.ctx, r.employeeId).catch(logged("fin de contrat, équipements", null));
    revalidatePath("/equipe", "layout");
    return {
      ...idle,
      status: "success",
      message: [
        "Fin de contrat enregistrée.",
        r.removed.length
          ? `${r.removed.length > 1 ? "Les changements prévus" : "Le changement prévu"} le ${r.removed.map((d) => d.split("-").reverse().join("/")).join(" et le ")}, après ce départ, ${r.removed.length > 1 ? "sont retirés" : "est retiré"} du contrat.`
          : "",
        r.exited ? exitMessage(r.exited) : "",
        r.shiftsLeft
          ? `Encore ${pluriel(r.shiftsLeft.count, "shift prévu", "shifts prévus")} après cette date, à partir du ${r.shiftsLeft.first.split("-").reverse().join("/")} : rendez-les à pourvoir en un clic, onglet Contrats de sa fiche.`
          : "",
        r.absencesLeft
          ? `Encore ${pluriel(r.absencesLeft.count, "jour d'absence posé", "jours d'absence posés")} après cette date, à partir du ${r.absencesLeft.first.split("-").reverse().join("/")} : à retirer au même endroit, sinon la préparation de la paie les compte jusqu'au départ.`
          : "",
        gear ? `À récupérer : ${gear.titles.join(", ")}.` : "",
      ]
        .filter(Boolean)
        .join(" "),
    };
  } catch (e) {
    return toError(e);
  }
}

export async function archiveEmployeeAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  try {
    const r = await setEmployeeArchived(s.ctx, str(f, "id"), f.get("archived") === "1");
    revalidatePath("/equipe", "layout");
    return {
      ...idle,
      status: "success",
      message: r.exited
        ? `Salarié sorti des effectifs. ${exitMessage(r.exited)}`
        : "Salarié réintégré. Son accès à ALTAIR n'est pas rendu d'office.",
    };
  } catch (e) {
    return toError(e);
  }
}

export async function planningHiddenAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  const hidden = f.get("hidden") === "1";
  try {
    await setEmployeePlanningHidden(s.ctx, str(f, "id"), hidden);
    revalidatePath("/equipe", "layout");
    revalidatePath("/planning", "layout");
    return {
      ...idle,
      status: "success",
      message: hidden
        ? "Salarié masqué du planning. Il reste dans les effectifs."
        : "Salarié de nouveau affiché au planning.",
    };
  } catch (e) {
    return toError(e);
  }
}

export async function deleteEmployeeAction(_p: ActionState, f: FormData): Promise<ActionState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  try {
    await deleteEmployee(s.ctx, str(f, "id"));
  } catch (e) {
    return toError(e);
  }
  revalidatePath("/equipe", "layout");
  revalidatePath("/planning", "layout");
  redirect("/equipe?supprime=1");
}

/** DPAE enregistrée sur le contrat initial (ADR-094) : date et n° d'accusé, déclaration « non concerné » avec motif, ou effacement. */
export async function recordDpaeAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("team.manage");
  try {
    await recordDpae(s.ctx, str(f, "contractId"), {
      status: str(f, "status") || null,
      declaredOn: str(f, "declaredOn"),
      reference: str(f, "reference"),
      note: str(f, "note"),
      vue: str(f, "dpaeVue"),
    });
  } catch (e) {
    const r = toError(e);
    return { status: "error", message: r.message };
  }
  revalidatePath("/equipe", "layout");
  revalidatePath("/conformite", "layout");
  revalidatePath("/alertes");
  return { status: "success", message: str(f, "status") ? "DPAE enregistrée dans ALTAIR." : "Saisie DPAE effacée." };
}

export type AddressLookupState = { ok: true; results: AddressSuggestion[] } | { ok: false; error: string };

/** Suggestions d'adresses (ou de communes de naissance) pendant la saisie de la fiche salarié. Seul le texte tapé est envoyé. */
export async function lookupAddressAction(q: string, kind: AddressKind = "address"): Promise<AddressLookupState> {
  q = asText(q);
  await requirePage("team.manage");
  try {
    return {
      ok: true,
      results: await searchAddresses(String(q ?? ""), kind === "municipality" ? "municipality" : "address"),
    };
  } catch (e) {
    if (e instanceof AddressDirectoryError) return { ok: false, error: e.message };
    console.error("[equipe] adresses", e);
    return { ok: false, error: "Suggestions indisponibles pour le moment : saisissez à la main." };
  }
}
