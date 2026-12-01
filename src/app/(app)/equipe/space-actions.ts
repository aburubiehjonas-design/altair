"use server";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { PlanningError } from "@/lib/services/planning";
import { EMPLOYEE_ACCESS_KINDS, SpaceError, decideAbsenceRequest, type EmployeeAccessKind, deleteEmployeeFile, grantEmployeeAccess, revokeEmployeeAccess, setEmployeeAccessKind, uploadEmployeeFileDetailed } from "@/lib/services/employee-space";
import { SwapError, decideSwap } from "@/lib/services/shift-swaps";
import type { FormState } from "@/components/ui/action-form";

function fail(e: unknown): FormState {
  if (e instanceof SpaceError || e instanceof PlanningError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[équipe, espace salarié]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}
const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const accessKind = (v: string): EmployeeAccessKind => (EMPLOYEE_ACCESS_KINDS as readonly string[]).includes(v) ? v as EmployeeAccessKind : "staff";

/** Adresse publique du site pour le lien d'invitation (variable d'environnement, sinon l'hôte de la requête). */
async function origin() {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
}

export async function grantAccessAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("team.manage");
  const id = str(f, "employeeId");
  try {
    const r = await grantEmployeeAccess(s.ctx, id, undefined, accessKind(str(f, "kind")));
    revalidatePath(`/equipe/${id}`);
    if (!r.token) return { status: "success", message: r.reason === "shared_pending"
      ? "Accès ouvert. Ce compte n'est pas encore activé et a accès à une autre organisation : la personne choisit son mot de passe via « mot de passe oublié » sur la page de connexion."
      : "Accès ouvert. Ce compte existe déjà : la personne se connecte avec son mot de passe habituel." };
    if (r.emailed) deliverAfterResponse(s.ctx.organizationId);
    return { status: "success", message: r.emailed ? "Accès ouvert. Le lien a été envoyé au salarié par e-mail ; vous pouvez aussi le lui transmettre vous-même :" : "Accès ouvert. Transmettez ce lien au salarié (SMS, messagerie) : il y choisit son mot de passe.", link: `${await origin()}/bienvenue#jeton=${r.token}` };
  } catch (e) { return fail(e); }
}

export async function accessKindAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("team.manage");
  const id = str(f, "employeeId");
  const kind = accessKind(str(f, "kind"));
  try { await setEmployeeAccessKind(s.ctx, id, kind); } catch (e) { return fail(e); }
  revalidatePath(`/equipe/${id}`);
  return { status: "success", message: kind === "cuisine" ? "Accès limité à l'HACCP (relevés, tâches, pannes)." : kind === "rh" ? "Accès RH et planning : fiches salariés, planning, pointeuse et documents RH." : "Accès à l'espace salarié complet." };
}

export async function revokeAccessAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("team.manage");
  const id = str(f, "employeeId");
  try { await revokeEmployeeAccess(s.ctx, id); } catch (e) { return fail(e); }
  revalidatePath(`/equipe/${id}`);
  return { status: "success", message: "Accès retiré : la personne ne peut plus se connecter à votre organisation." };
}

export async function uploadFileAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("team.manage");
  const id = str(f, "employeeId");
  const file = f.get("file");
  if (!(file instanceof File) || !file.size) return { status: "error", message: "Choisissez un fichier." };
  let dup: Awaited<ReturnType<typeof uploadEmployeeFileDetailed>>["duplicate"];
  try {
    dup = (await uploadEmployeeFileDetailed(s.ctx, id, { category: str(f, "category"), title: str(f, "title"), period: str(f, "period"), fileName: file.name,
      bytes: new Uint8Array(await file.arrayBuffer()), visibleToEmployee: f.get("hidden") !== "on" })).duplicate;
  } catch (e) { return fail(e); }
  revalidatePath(`/equipe/${id}`);
  // Doublon exact : signalé, jamais bloquant.
  const note = !dup ? "" : "hidden" in dup ? " Ce fichier est identique à un fichier déjà déposé que vous ne pouvez pas consulter." : ` Ce fichier est identique à « ${dup.title} », déjà déposé.`;
  return { status: "success", message: `Fichier déposé.${note}` };
}

export async function deleteFileAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("team.manage");
  try { await deleteEmployeeFile(s.ctx, str(f, "fileId")); } catch (e) { return fail(e); }
  revalidatePath(`/equipe/${str(f, "employeeId")}`);
  return { status: "success", message: "Fichier supprimé." };
}

export async function decideRequestAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("team.manage");
  const accept = str(f, "decision") === "accept";
  try { await decideAbsenceRequest(s.ctx, str(f, "id"), accept, str(f, "note")); } catch (e) { return fail(e); }
  deliverAfterResponse(s.ctx.organizationId);
  revalidatePath("/equipe/demandes");
  revalidatePath("/planning");
  return { status: "success", message: accept ? "Demande acceptée : l'absence est posée au planning." : "Demande refusée." };
}

export async function decideSwapAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("team.manage");
  const accept = str(f, "decision") === "accept";
  try { await decideSwap(s.ctx, str(f, "id"), accept, str(f, "note")); } catch (e) {
    if (e instanceof SwapError) return { status: "error", message: e.message };
    return fail(e);
  }
  deliverAfterResponse(s.ctx.organizationId);
  revalidatePath("/equipe/demandes");
  revalidatePath("/planning");
  return { status: "success", message: accept ? "Échange validé : le planning est à jour et les deux salariés sont prévenus." : "Échange refusé." };
}
