"use server";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { PlanningError } from "@/lib/services/planning";
import { EMPLOYEE_ACCESS_KINDS, SpaceError, decideAbsenceRequest, type EmployeeAccessKind, deleteEmployeeFile, grantEmployeeAccess, grantEmployeeAccessBulk, revokeEmployeeAccess, setEmployeeAccessParts, setEmployeePassword, uploadEmployeeFileDetailed } from "@/lib/services/employee-space";
import { describeParts } from "@/lib/team/access-parts";
import type { FormState } from "@/components/ui/action-form";

function fail(e: unknown): FormState {
  if (e instanceof SpaceError || e instanceof PlanningError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[équipe, espace salarié]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}
const str = (f: FormData, k: string) => String(f.get(k) ?? "");
const accessKind = (v: string): EmployeeAccessKind => (EMPLOYEE_ACCESS_KINDS as readonly string[]).includes(v) ? v as EmployeeAccessKind : "staff";
/** Cases cochées (« parts ») ; ancien champ unique « kind » accepté. */
const accessInput = (f: FormData): EmployeeAccessKind | string[] => f.has("kind") && !f.has("parts") ? accessKind(str(f, "kind")) : f.getAll("parts").map(String);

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
    const r = await grantEmployeeAccess(s.ctx, id, undefined, accessInput(f), str(f, "password"));
    revalidatePath(`/equipe/${id}`);
    // Invitation et e-mails d'installation des applications (un par accès, v0.252) : envoyés tout de suite.
    deliverAfterResponse(s.ctx.organizationId);
    if (r.reason === "password") return { status: "success", message: "Accès ouvert avec le mot de passe choisi. Donnez au salarié son e-mail et ce mot de passe. Il reçoit par e-mail, pour chaque accès, le lien de l'application à installer sur son téléphone." };
    if (!r.token) return { status: "success", message: r.reason === "shared_pending"
      ? "Accès ouvert. Ce compte n'est pas encore activé et a accès à une autre organisation : la personne choisit son mot de passe via « mot de passe oublié » sur la page de connexion."
      : "Accès ouvert. Ce compte existe déjà : la personne se connecte avec son mot de passe habituel." };
    return { status: "success", message: r.emailed ? "Accès ouvert. Le lien a été envoyé au salarié par e-mail ; vous pouvez aussi le lui transmettre vous-même :" : "Accès ouvert. Transmettez ce lien au salarié (SMS, messagerie) : il y choisit son mot de passe.", link: `${await origin()}/bienvenue#jeton=${r.token}` };
  } catch (e) { return fail(e); }
}

/** Nouveau mot de passe choisi par le responsable (oubli ou première connexion du salarié). */
export async function setPasswordAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("team.manage");
  const id = str(f, "employeeId");
  try { await setEmployeePassword(s.ctx, id, str(f, "password")); } catch (e) { return fail(e); }
  revalidatePath(`/equipe/${id}`);
  return { status: "success", message: "Mot de passe enregistré. Donnez-le au salarié : il se connecte avec son e-mail et ce mot de passe." };
}

export async function accessKindAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("team.manage");
  const id = str(f, "employeeId");
  let parts;
  try { parts = await setEmployeeAccessParts(s.ctx, id, accessInput(f)); } catch (e) { return fail(e); }
  revalidatePath(`/equipe/${id}`);
  deliverAfterResponse(s.ctx.organizationId);
  return { status: "success", message: `Accès enregistrés : ${describeParts(parts)}. Chaque accès ajouté envoie au salarié le lien de son application par e-mail.` };
}

export type BulkAccessState = { status: "idle" | "success" | "error"; message: string | null; rows: { name: string; ok: boolean; link: string | null; note: string }[] };

/** Plusieurs salariés cochés dans la liste de l'équipe : mêmes accès pour tous. */
export async function bulkGrantAccessAction(_p: BulkAccessState, f: FormData): Promise<BulkAccessState> {
  const s = await requirePage("team.manage");
  try {
    const r = await grantEmployeeAccessBulk(s.ctx, f.getAll("employeeIds").map(String), f.getAll("parts").map(String));
    revalidatePath("/equipe");
    const ok = r.results.filter((x) => x.ok);
    if (ok.length) deliverAfterResponse(s.ctx.organizationId);
    const base = await origin();
    return {
      status: ok.length ? "success" : "error",
      message: ok.length ? `${ok.length} accès ouvert${ok.length > 1 ? "s" : ""} : ${r.label}.` : "Aucun accès ouvert.",
      rows: r.results.map((x) => ({
        name: x.name, ok: x.ok,
        link: x.ok && x.token ? `${base}/bienvenue#jeton=${x.token}` : null,
        note: !x.ok ? x.error ?? "Refusé." : x.token ? (x.emailed ? "Invitation envoyée par e-mail (lien aussi ci-contre)." : "Lien à transmettre (SMS, messagerie), valable 7 jours.") : "Compte existant : il se connecte avec son mot de passe habituel.",
      })),
    };
  } catch (e) {
    const st = fail(e);
    return { status: "error", message: st.message, rows: [] };
  }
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
