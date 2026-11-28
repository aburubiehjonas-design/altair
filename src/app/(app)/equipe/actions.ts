"use server";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { TeamError, addContract, createEmployee, endContract, setEmployeeArchived, updateEmployee } from "@/lib/services/team";

export type ActionState = { status: "idle" | "success" | "error"; message: string | null; fieldErrors: Record<string, string> };
const idle: ActionState = { status: "idle", message: null, fieldErrors: {} };

function toError(e: unknown): ActionState {
  if (e instanceof ZodError) {
    const fieldErrors: Record<string, string> = {};
    for (const i of e.issues) fieldErrors[i.path.join(".") || "form"] ??= i.message;
    return { status: "error", message: "Le formulaire contient des erreurs : " + [...new Set(Object.values(fieldErrors))].slice(0, 3).join(" · "), fieldErrors };
  }
  if (e instanceof TeamError || e instanceof PermissionDeniedError) return { status: "error", message: e.message, fieldErrors: {} };
  console.error("[equipe]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré.", fieldErrors: {} };
}

const EMPLOYEE_FIELDS = ["establishmentId", "team", "gender", "firstName", "birthName", "lastName", "birthDate", "birthPlace", "birthCountry", "nationality", "familySituation",
  "workPermitType", "workPermitNumber", "workPermitExpiry", "email", "phone", "addressLine", "postalCode", "city", "emergencyContact", "emergencyPhone",
  "bic", "accountHolder", "disability", "medicalVisitDate", "reinforcedMedical", "notes"] as const;
const CONTRACT_FIELDS = ["kind", "startDate", "endDate", "trialEndDate", "position", "level", "step", "category", "weeklyHours", "hourlyRateGross", "monthlyGross", "cddReason", "replacedPerson", "mealBenefit"] as const;

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function employeeValues(f: FormData, prefix = "") {
  const v: Record<string, unknown> = Object.fromEntries(EMPLOYEE_FIELDS.map((k) => [k, str(f, prefix + k)]));
  // Champs sensibles : absents du formulaire = inchangés ; case « effacer » = vidés.
  for (const k of ["socialSecurity", "iban"] as const) {
    const raw = f.get(k);
    if (f.get(`${k}Clear`) === "on") v[k] = "";
    else if (typeof raw === "string" && raw.trim()) v[k] = raw;
  }
  return v;
}
const contractValues = (f: FormData, prefix = "") => Object.fromEntries(CONTRACT_FIELDS.map((k) => [k, str(f, prefix + k)])) as Record<string, string>;

export async function createEmployeeAction(_p: ActionState, f: FormData): Promise<ActionState> {
  const s = await requirePage("team.manage");
  let id: string;
  try {
    const withContract = f.get("withContract") === "on";
    id = (await createEmployee(s.ctx, { ...employeeValues(f), ...(withContract ? { contract: contractValues(f, "c_") } : {}) } as never)).id;
  } catch (e) {
    const r = toError(e);
    // Les erreurs du contrat initial portent le préfixe « contract. » : on les rattache aux champs c_*.
    r.fieldErrors = Object.fromEntries(Object.entries(r.fieldErrors).map(([k, m]) => [k.startsWith("contract.") ? "c_" + k.slice(9) : k, m]));
    return r;
  }
  revalidatePath("/equipe");
  redirect(`/equipe/${id}?cree=1`);
}

export async function updateEmployeeAction(_p: ActionState, f: FormData): Promise<ActionState> {
  const s = await requirePage("team.manage");
  try {
    await updateEmployee(s.ctx, str(f, "id"), employeeValues(f) as never);
    revalidatePath("/equipe", "layout");
    return { ...idle, status: "success", message: "Fiche salarié enregistrée." };
  } catch (e) { return toError(e); }
}

export async function addContractAction(_p: ActionState, f: FormData): Promise<ActionState> {
  const s = await requirePage("team.manage");
  const employeeId = str(f, "employeeId");
  try {
    await addContract(s.ctx, employeeId, { ...contractValues(f), amendsId: str(f, "amendsId") || null } as never);
  } catch (e) { return toError(e); }
  revalidatePath("/equipe", "layout");
  redirect(`/equipe/${employeeId}?onglet=contrats`);
}

export async function endContractAction(_p: ActionState, f: FormData): Promise<ActionState> {
  const s = await requirePage("team.manage");
  try {
    await endContract(s.ctx, str(f, "contractId"), { endDate: str(f, "endDate"), endReason: str(f, "endReason") });
  } catch (e) { return toError(e); }
  revalidatePath("/equipe", "layout");
  return { ...idle, status: "success", message: "Fin de contrat enregistrée." };
}

export async function archiveEmployeeAction(_p: ActionState, f: FormData): Promise<ActionState> {
  const s = await requirePage("team.manage");
  try {
    await setEmployeeArchived(s.ctx, str(f, "id"), f.get("archived") === "1");
  } catch (e) { return toError(e); }
  revalidatePath("/equipe", "layout");
  return { ...idle, status: "success", message: f.get("archived") === "1" ? "Salarié sorti des effectifs." : "Salarié réintégré." };
}
