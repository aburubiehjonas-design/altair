"use server";
import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { readSessionToken, requestMeta, requirePage, setAdminReturnCookie, setSessionCookie } from "@/lib/auth/session";
import { getSession } from "@/lib/services/auth";
import { deleteClient, renameClient, startAssistance } from "@/lib/services/platform-admin";
import { PlatformAccessError, PlatformActionError, isPlatformAdmin, reactivateOrganization, setPlatformMailOrganization, setSignupOpen, suspendOrganization } from "@/lib/services/platform";
import { setOrganizationSuppliers } from "@/lib/services/platform-catalog";
import type { FormState } from "@/components/ui/action-form";

/** Chaque action relit le droit en base ; un compte qui n'est pas administrateur de la plateforme reçoit « introuvable ». */
async function admin() {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  return { userId: s.user.id, meta: { ip: (await requestMeta()).ip } };
}

function fail(e: unknown): FormState {
  if (e instanceof PlatformAccessError) notFound();
  if (e instanceof PlatformActionError) return { status: "error", message: e.message };
  console.error("[plateforme]", e);
  return { status: "error", message: "Erreur technique : rien n'a été modifié." };
}

export async function setSignupOpenAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await admin();
  const open = f.get("open") === "1";
  try {
    await setSignupOpen(a.userId, open, a.meta);
  } catch (e) { return fail(e); }
  revalidatePath("/plateforme/site");
  return { status: "success", message: open ? "Inscriptions ouvertes : de nouveaux restaurants peuvent créer leur compte." : "Inscriptions fermées : la page d'inscription l'indique aux visiteurs." };
}

export async function suspendOrganizationAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await admin();
  try {
    await suspendOrganization(a.userId, String(f.get("organizationId") ?? ""), a.meta);
  } catch (e) { return fail(e); }
  revalidatePath("/plateforme", "layout");
  return { status: "success", message: "Client suspendu." };
}

export async function reactivateOrganizationAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await admin();
  try {
    await reactivateOrganization(a.userId, String(f.get("organizationId") ?? ""), a.meta);
  } catch (e) { return fail(e); }
  revalidatePath("/plateforme", "layout");
  return { status: "success", message: "Client réactivé." };
}

export async function setPlatformMailAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await admin();
  const id = String(f.get("organizationId") ?? "").trim();
  try {
    await setPlatformMailOrganization(a.userId, id || null, a.meta);
  } catch (e) { return fail(e); }
  revalidatePath("/plateforme/site");
  return { status: "success", message: id ? "Boîte d'envoi de la plateforme enregistrée." : "Boîte d'envoi retirée : l'inscription en ligne est indisponible tant qu'aucune boîte n'est choisie." };
}

/**
 * Se connecter sur le compte d'un client (assistance) : la session de l'administrateur est gardée à part (cookie de retour),
 * la session d'assistance la remplace, puis ouverture de l'accueil du client. Bouton « Quitter » du bandeau pour revenir.
 */
export async function startAssistanceAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await admin();
  const own = await readSessionToken();
  const mine = own ? await getSession(own) : null;
  if (!own || !mine || mine.user.id !== a.userId) return { status: "error", message: "Session introuvable : reconnectez-vous." };
  let started: Awaited<ReturnType<typeof startAssistance>>;
  try {
    const userId = String(f.get("userId") ?? "").trim();
    started = await startAssistance(a.userId, String(f.get("organizationId") ?? ""), { ip: a.meta.ip, userAgent: (await requestMeta()).userAgent }, userId || undefined);
  } catch (e) { return fail(e); }
  await setAdminReturnCookie(own, mine.session.expiresAt);
  await setSessionCookie(started.token, started.expiresAt);
  redirect("/");
}

export async function deleteClientAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await admin();
  try {
    await deleteClient(a.userId, { organizationId: String(f.get("organizationId") ?? ""), confirmName: String(f.get("confirmName") ?? "") }, a.meta);
  } catch (e) { return fail(e); }
  revalidatePath("/plateforme");
  redirect("/plateforme?supprime=1");
}

export async function renameClientAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await admin();
  try {
    await renameClient(a.userId, { organizationId: String(f.get("organizationId") ?? ""), name: String(f.get("name") ?? "") }, a.meta);
  } catch (e) { return fail(e); }
  revalidatePath("/", "layout");
  return { status: "success", message: "Nom enregistré." };
}

/** Fournisseurs de la base Achats attribués à un client (v0.230) : tous, ou seulement ceux cochés. */
export async function setOrganizationSuppliersAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await admin();
  const organizationId = String(f.get("organizationId") ?? "");
  const restricted = f.get("mode") === "selection";
  try {
    const r = await setOrganizationSuppliers(a.userId, organizationId, { restricted, supplierIds: f.getAll("supplierIds").map(String) }, a.meta);
    revalidatePath(`/plateforme/${organizationId}`);
    const parts = [restricted ? `${r.assigned} fournisseur${r.assigned > 1 ? "s" : ""} attribué${r.assigned > 1 ? "s" : ""}.` : "Tous les fournisseurs de la base."];
    if (r.suppliersAdded || r.pricesAdded) parts.push(`Ajoutés chez le client : ${r.suppliersAdded} fournisseur${r.suppliersAdded > 1 ? "s" : ""}, ${r.pricesAdded} prix.`);
    if (r.suppliersRemoved) parts.push(`Retirés : ${r.suppliersRemoved} fournisseur${r.suppliersRemoved > 1 ? "s" : ""} (sauf ce qu'il a déjà utilisé ou modifié).`);
    return { status: "success", message: parts.join(" ") };
  } catch (e) { return fail(e); }
}
