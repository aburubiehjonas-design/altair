"use server";
import { notFound, redirect } from "next/navigation";
import { revalidatePath } from "next/cache";
import { readSessionToken, requestMeta, requirePage, setAdminReturnCookie, setSessionCookie } from "@/lib/auth/session";
import { getSession } from "@/lib/services/auth";
import { deleteClient, renameClient, startAssistance } from "@/lib/services/platform-admin";
import { inviteTeamMember, setTeamClients, setTeamPoles } from "@/lib/services/platform-team";
import { MemberError } from "@/lib/services/members";
import { PlatformAccessError, PlatformActionError, isPlatformAdmin, platformAccess, reactivateOrganization, setPlatformMailOrganization, setSignupOpen, suspendOrganization } from "@/lib/services/platform";
import { setOrganizationSuppliers } from "@/lib/services/platform-catalog";
import { setCustomerRefs } from "@/lib/services/supplier-customer-refs";
import { BASE_ACHATS_ACTIVE } from "@/lib/purchasing/central";
import { addBackground, archiveBackground, setEstablishmentStyle, updateBackground } from "@/lib/services/poster-backgrounds";
import type { FormState } from "@/components/ui/action-form";

/** Chaque action relit le droit en base ; un compte qui n'est pas administrateur de la plateforme reçoit « introuvable ». */
async function admin() {
  const s = await requirePage();
  if (!(await isPlatformAdmin(s.user.id))) notFound();
  return { userId: s.user.id, meta: { ip: (await requestMeta()).ip } };
}

/** Membre de l'équipe Admin ALTAIR (super-administrateur ou pôle) : relu en base. */
async function teamMember() {
  const s = await requirePage();
  if (!(await platformAccess(s.user.id))) notFound();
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
  const a = await teamMember();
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

export async function inviteTeamMemberAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await admin();
  let r: Awaited<ReturnType<typeof inviteTeamMember>>;
  try {
    r = await inviteTeamMember(a.userId, { name: String(f.get("name") ?? ""), email: String(f.get("email") ?? ""), poles: f.getAll("poles").map(String) as never }, a.meta);
  } catch (e) {
    if (e instanceof Error && e.name === "ZodError") return { status: "error", message: "Nom, e-mail et au moins un pôle sont obligatoires." };
    if (e instanceof MemberError) return { status: "error", message: e.message };
    return fail(e);
  }
  revalidatePath("/plateforme/equipe");
  return { status: "success", message: r.created ? (r.invite?.emailed ? "Invitation envoyée par e-mail." : "Compte créé ; l'e-mail n'a pas pu partir, renvoyez l'invitation depuis Administration › Membres.") : "Pôles ajoutés à son compte." };
}

export async function setTeamPolesAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await admin();
  try {
    await setTeamPoles(a.userId, String(f.get("userId") ?? ""), f.getAll("poles").map(String), a.meta);
  } catch (e) { return fail(e); }
  revalidatePath("/plateforme/equipe");
  return { status: "success", message: "Enregistré." };
}

/** Restaurants confiés à un membre de l'équipe (v0.307) : tous ceux de ses pôles, ou seulement ceux cochés. */
export async function setTeamClientsAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await admin();
  const selection = f.get("mode") === "selection";
  try {
    await setTeamClients(a.userId, String(f.get("userId") ?? ""), selection ? f.getAll("clientIds").map(String).slice(0, 2000) : null, a.meta);
  } catch (e) { return fail(e); }
  revalidatePath("/plateforme/equipe");
  return { status: "success", message: selection ? "Restaurants confiés enregistrés." : "Tous les restaurants de ses pôles." };
}

/** Fournisseurs de la base Achats attribués à un client (v0.230) : tous, ou seulement ceux cochés. */
export async function setOrganizationSuppliersAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await admin();
  if (!BASE_ACHATS_ACTIVE) return { status: "error", message: "Retiré : chaque restaurant gère lui-même ses fournisseurs et ses numéros client." };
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

/** Numéros client par établissement (v0.296) : champs « ref:<établissement>:<fournisseur> », case vide = retiré. */
export async function setCustomerRefsAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await admin();
  if (!BASE_ACHATS_ACTIVE) return { status: "error", message: "Retiré : chaque restaurant gère lui-même ses fournisseurs et ses numéros client." };
  const organizationId = String(f.get("organizationId") ?? "");
  const entries = [...f.entries()].filter(([k]) => k.startsWith("ref:")).map(([k, v]) => {
    const [, establishmentId = "", supplierId = ""] = k.split(":");
    return { establishmentId, supplierId, customerRef: String(v) };
  });
  try {
    const r = await setCustomerRefs(a.userId, organizationId, entries, a.meta);
    revalidatePath(`/plateforme/${organizationId}`);
    return { status: "success", message: r.changed ? `${r.changed} numéro${r.changed > 1 ? "s" : ""} client enregistré${r.changed > 1 ? "s" : ""}.` : "Aucun changement." };
  } catch (e) { return fail(e); }
}

/* ── Fonds d'affiche (v0.270) : super-administrateur ── */

const target = (f: FormData) => ({ audience: String(f.get("audience") ?? "tous"), styles: f.getAll("styles").map(String), establishmentIds: f.getAll("establishmentIds").map(String) });

/** Un fond par appel (l'écran envoie les images choisies une à une). */
export async function addBackgroundAction(f: FormData): Promise<{ ok: true } | { ok: false; message: string }> {
  const a = await admin();
  const file = f.get("image");
  if (!(file instanceof File) || !file.size) return { ok: false, message: "Choisissez une image." };
  try {
    await addBackground(a.userId, { bytes: new Uint8Array(await file.arrayBuffer()), title: String(f.get("title") ?? "") || file.name.replace(/\.[a-z0-9]+$/i, ""), theme: String(f.get("theme") ?? ""), ...target(f) }, a.meta);
  } catch (e) {
    const r = fail(e);
    return { ok: false, message: r.message ?? "Erreur technique." };
  }
  revalidatePath("/plateforme/affichage");
  return { ok: true };
}

export async function updateBackgroundAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await admin();
  try {
    await updateBackground(a.userId, { id: String(f.get("id") ?? ""), title: String(f.get("title") ?? ""), theme: String(f.get("theme") ?? ""), ...target(f) }, a.meta);
  } catch (e) { return fail(e); }
  revalidatePath("/plateforme/affichage");
  return { status: "success", message: "Fond enregistré." };
}

export async function archiveBackgroundAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await admin();
  try { await archiveBackground(a.userId, String(f.get("id") ?? ""), a.meta); } catch (e) { return fail(e); }
  revalidatePath("/plateforme/affichage");
  return { status: "success", message: "Fond retiré." };
}

export async function setEstablishmentStyleAction(_p: FormState, f: FormData): Promise<FormState> {
  const a = await admin();
  try { await setEstablishmentStyle(a.userId, { establishmentId: String(f.get("establishmentId") ?? ""), style: String(f.get("style") ?? "") }, a.meta); } catch (e) { return fail(e); }
  revalidatePath("/plateforme", "layout");
  return { status: "success", message: "Type enregistré." };
}
