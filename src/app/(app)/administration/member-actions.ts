"use server";
import { revalidatePath } from "next/cache";
import { headers } from "next/headers";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { PermissionDeniedError } from "@/lib/auth/permissions";
import { MemberError, inviteMember, memberResetLink, removeMember, resendInvite, resetMemberPermissions, applyJobProfile, setMemberPermissions, setMemberTeams, updateMember } from "@/lib/services/members";
import { AccessProfileError, applyAccessProfile, deleteAccessProfile, installPredefinedProfiles, saveAccessProfile } from "@/lib/services/access-profiles";
import { redirect } from "next/navigation";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { verifyAuditChain } from "@/lib/services/audit-chain";
import type { FormState } from "@/components/ui/action-form";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError) return { status: "error", message: e.issues.map((i) => i.message).join(" · ") };
  if (e instanceof MemberError || e instanceof PermissionDeniedError) return { status: "error", message: e.message };
  console.error("[administration, membres]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré." };
}
async function origin() {
  if (process.env.APP_URL) return process.env.APP_URL.replace(/\/$/, "");
  const h = await headers();
  return `${h.get("x-forwarded-proto") ?? "https"}://${h.get("x-forwarded-host") ?? h.get("host")}`;
}
const scope = (f: FormData) => ({ role: str(f, "role") as "manager", allEstablishments: str(f, "scope") !== "restreint", establishmentIds: f.getAll("establishmentIds").map(String) });
const LINK_LABEL = "Lien à transmettre (valable 7 jours, une seule utilisation) :";

export async function inviteMemberAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("members.manage");
  try {
    const r = await inviteMember(s.ctx, { name: str(f, "name"), email: str(f, "email"), ...scope(f) });
    revalidatePath("/administration");
    if (!r.token) return { status: "success", message: r.reason === "shared_pending"
      ? "Membre ajouté. Ce compte n'est pas encore activé et a accès à une autre organisation : la personne choisit son mot de passe via « mot de passe oublié » sur la page de connexion."
      : "Membre ajouté. Ce compte existe déjà : la personne se connecte avec son mot de passe habituel." };
    if (r.emailed) deliverAfterResponse(s.ctx.organizationId);
    return { status: "success", message: r.emailed ? "Invitation envoyée par e-mail. Vous pouvez aussi transmettre le lien vous-même :" : "Membre ajouté. Transmettez-lui ce lien pour choisir son mot de passe :", link: `${await origin()}/bienvenue#jeton=${r.token}`, linkLabel: LINK_LABEL };
  } catch (e) { return fail(e); }
}

export async function updateMemberAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("members.manage");
  try { await updateMember(s.ctx, str(f, "id"), scope(f)); } catch (e) { return fail(e); }
  revalidatePath("/administration");
  return { status: "success", message: "Accès mis à jour. La personne devra se reconnecter." };
}

export async function resendInviteAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("members.manage");
  try {
    const r = await resendInvite(s.ctx, str(f, "id"));
    if (r.emailed) deliverAfterResponse(s.ctx.organizationId);
    revalidatePath("/administration");
    return { status: "success", message: r.emailed ? "Nouveau lien envoyé par e-mail (l'ancien ne fonctionne plus) :" : "Nouveau lien (l'ancien ne fonctionne plus) :", link: `${await origin()}/bienvenue#jeton=${r.token}`, linkLabel: LINK_LABEL };
  } catch (e) { return fail(e); }
}

export async function removeMemberAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("members.manage");
  try { await removeMember(s.ctx, str(f, "id")); } catch (e) { return fail(e); }
  revalidatePath("/administration");
  return { status: "success", message: "Accès retiré." };
}

export async function resetLinkAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("members.manage");
  try {
    const r = await memberResetLink(s.ctx, str(f, "id"));
    return { status: "success", message: "Lien créé. Transmettez-le directement à la personne (SMS, de vive voix) :", link: `${await origin()}/reinitialiser#jeton=${r.token}`, linkLabel: "Lien de nouveau mot de passe (valable 24 heures, une seule utilisation) :" };
  } catch (e) { return fail(e); }
}

export async function setMemberPermissionsAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("members.manage");
  try {
    const r = await setMemberPermissions(s.ctx, str(f, "id"), f.getAll("permissions").map(String));
    revalidatePath("/administration");
    revalidatePath(`/administration/membres/${str(f, "id")}`);
    return { status: "success", message: !r.added.length && !r.removed.length ? "Accès enregistrés : identiques à ceux du rôle." : `Accès enregistrés : ${r.added.length} ajouté(s), ${r.removed.length} retiré(s) par rapport au rôle.` };
  } catch (e) { return fail(e); }
}

export async function applyJobProfileAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("members.manage");
  try {
    const r = await applyJobProfile(s.ctx, str(f, "id"), str(f, "profile"));
    revalidatePath("/administration");
    revalidatePath(`/administration/membres/${str(f, "id")}`);
    return { status: "success", message: `Profil appliqué : ${r.added.length} accès ajouté(s), ${r.removed.length} retiré(s) par rapport au rôle.` };
  } catch (e) { return fail(e); }
}

export async function resetMemberPermissionsAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("members.manage");
  try { await resetMemberPermissions(s.ctx, str(f, "id")); } catch (e) { return fail(e); }
  revalidatePath("/administration");
  revalidatePath(`/administration/membres/${str(f, "id")}`);
  return { status: "success", message: "Accès ramenés à ceux du rôle." };
}

/** Vérifie l'intégrité du journal d'audit chaîné (TRA-001), droit « audit.view ». Lecture seule. */
export async function verifyAuditChainAction(_p: FormState, _f: FormData): Promise<FormState> {
  const s = await requirePage("audit.view");
  try {
    const r = await verifyAuditChain(s.ctx);
    return r.ok
      ? { status: "success", message: `Journal intègre : ${r.lines} ligne(s) vérifiée(s), aucune modification ni suppression.${r.last ? ` Dernière ligne n° ${r.last.seq}, empreinte ${r.last.hash} : notez-les, une prochaine vérification doit montrer un numéro au moins égal et la même empreinte pour cette ligne.` : ""}` }
      : { status: "error", message: `Journal altéré${r.broken!.seq === null ? "" : ` à la ligne n° ${r.broken!.seq}`} (${r.broken!.reason}). Prévenez l'exploitant : la dernière sauvegarde fait foi.` };
  } catch (e) { return fail(e); }
}

/** Profil métier livré (code simple) ou profil d'accès de l'organisation (« profil:<id> »). */
export async function applyProfileAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("members.manage");
  const id = str(f, "id"), profile = str(f, "profile");
  try {
    const r = profile.startsWith("profil:") ? await applyAccessProfile(s.ctx, id, profile.slice(7)) : await applyJobProfile(s.ctx, id, profile);
    revalidatePath(`/administration/membres/${id}`);
    return { status: "success", message: `Profil appliqué : ${r.added.length} accès ajouté(s), ${r.removed.length} retiré(s) par rapport au rôle. Modifiable case par case ci-dessous.` };
  } catch (e) { return e instanceof AccessProfileError ? { status: "error", message: e.message } : fail(e); }
}

export async function setMemberTeamsAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("members.manage");
  const id = str(f, "id");
  try {
    const teams = await setMemberTeams(s.ctx, id, [...f.getAll("teams").map(String), ...str(f, "otherTeam").split(",")]);
    revalidatePath(`/administration/membres/${id}`);
    return { status: "success", message: teams.length ? `Services enregistrés : ${teams.join(", ")}.` : "Tous les services." };
  } catch (e) { return fail(e); }
}

const profileInput = (f: FormData) => ({
  name: str(f, "name"), role: str(f, "role") as "manager", description: str(f, "description"),
  permissions: f.getAll("permissions").map(String), teams: [...f.getAll("teams").map(String), ...str(f, "otherTeam").split(",")],
});

export async function saveAccessProfileAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("members.manage");
  const id = str(f, "profileId") || null;
  let saved: string;
  try { saved = (await saveAccessProfile(s.ctx, id, profileInput(f))).id; } catch (e) { return e instanceof AccessProfileError ? { status: "error", message: e.message } : fail(e); }
  revalidatePath("/administration/profils");
  if (!id) redirect(`/administration/profils?p=${saved}&ok=1`);
  return { status: "success", message: "Profil enregistré. Réappliquez-le aux personnes concernées pour mettre à jour leurs accès." };
}

export async function deleteAccessProfileAction(_p: FormState, f: FormData): Promise<FormState> {
  const s = await requirePage("members.manage");
  try { await deleteAccessProfile(s.ctx, str(f, "profileId")); } catch (e) { return e instanceof AccessProfileError ? { status: "error", message: e.message } : fail(e); }
  revalidatePath("/administration/profils");
  redirect("/administration/profils");
}

export async function installProfilesAction(_p: FormState, _f: FormData): Promise<FormState> {
  const s = await requirePage("members.manage");
  try {
    const r = await installPredefinedProfiles(s.ctx);
    revalidatePath("/administration/profils");
    return { status: "success", message: r.created ? `${r.created} profil(s) prédéfini(s) ajouté(s) : modifiez-les à votre façon.` : "Les profils prédéfinis sont déjà là." };
  } catch (e) { return e instanceof AccessProfileError ? { status: "error", message: e.message } : fail(e); }
}
