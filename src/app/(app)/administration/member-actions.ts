"use server";
import { DomainError } from "@/lib/errors";
import { uneSeuleFois } from "@/lib/web/une-seule-fois";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { headers } from "next/headers";
import { ZodError } from "zod";
import { requirePage } from "@/lib/auth/session";
import { type AccessContext } from "@/lib/auth/permissions";
import { confirmOwnPassword } from "@/lib/services/account/account";
import { transferOwnership } from "@/lib/services/account/members-transfert";
import { inviteMember, memberResetLink, resendInvite } from "@/lib/services/account/members-invitations";
import { removeMember, updateMember } from "@/lib/services/account/members";
import { resetMemberPermissions, applyJobProfile, setMemberPermissions } from "@/lib/services/account/members-droits";
import { stoppedDevicesOf } from "@/lib/services/account/tablets";
import { logged } from "@/lib/fallback";
import { MODULE_ROLES } from "@/lib/auth/module-roles";
import { deliverAfterResponse } from "@/lib/web/mail-after";
import { verifyAuditChain } from "@/lib/services/core/audit-chain";
import { publicOrigin } from "@/lib/http/public-origin";
import type { FormState } from "@/components/ui/action-form";
import { pluriel } from "@/lib/format/pluriel";
import { asForm } from "@/lib/web/action-args";

const str = (f: FormData, k: string) => String(f.get(k) ?? "");
function fail(e: unknown): FormState {
  if (e instanceof ZodError) return { status: "error", message: e.issues.map((i) => i.message).join(" · ") };
  if (e instanceof DomainError) return { status: "error", message: e.message };
  console.error("[administration, membres]", e);
  return { status: "error", message: "Erreur technique : rien n'a été enregistré. Réessayez dans un instant." };
}
async function origin() {
  return publicOrigin(await headers());
}
/** Rôle complet choisi, sinon rôles par module (une valeur par module : mr_haccp, mr_rh, mr_achats). */
const scope = (f: FormData) => ({
  role: (str(f, "role") || "module") as "manager",
  moduleRoles: Object.fromEntries(MODULE_ROLES.map((d) => [d.code, str(f, `mr_${d.code}`) || "aucun"])),
  allEstablishments: str(f, "scope") !== "restreint",
  establishmentIds: f.getAll("establishmentIds").map(String),
});
/** Tablettes que ce changement de droits vient d'arrêter : la cuisine ne le découvre pas en plein service (C07-026). */
async function stoppedNote(ctx: AccessContext, membershipId: string) {
  const names = await stoppedDevicesOf(ctx, membershipId).catch(logged("administration/tablettes", [] as string[]));
  return names.length
    ? ` Attention, sans ces droits ${names.length > 1 ? "ces appareils s'arrêtent" : "cet appareil s'arrête"} : ${names.join(", ")}. Touchez « Remettre en service » dans Tablettes et téléphones du module.`
    : "";
}
const LINK_LABEL = "Lien à transmettre (valable 7 jours, une seule utilisation) :";

export async function inviteMemberAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("members.manage");
  return uneSeuleFois(f, s.ctx.userId, async () => {
    try {
      const r = await inviteMember(s.ctx, { name: str(f, "name"), email: str(f, "email"), ...scope(f) });
      revalidatePath("/administration", "layout");
      if (!r.token)
        return {
          status: "success",
          message:
            r.reason === "shared_pending"
              ? "Membre ajouté. Ce compte n'est pas encore activé et a accès à une autre organisation : la personne choisit son mot de passe via « mot de passe oublié » sur la page de connexion."
              : "Membre ajouté. Ce compte existe déjà : la personne se connecte avec son mot de passe habituel.",
        };
      if (r.emailed) deliverAfterResponse(s.ctx.organizationId);
      return {
        status: "success",
        message: r.emailed
          ? "Invitation envoyée par e-mail. Vous pouvez aussi transmettre le lien vous-même :"
          : "Membre ajouté. Transmettez-lui ce lien pour choisir son mot de passe :",
        link: `${await origin()}/bienvenue#jeton=${r.token}`,
        linkLabel: LINK_LABEL,
      };
    } catch (e) {
      return fail(e);
    }
  });
}

export async function updateMemberAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("members.manage");
  let changed: boolean;
  try {
    changed = await updateMember(s.ctx, str(f, "id"), scope(f), undefined, str(f, "shown") || undefined);
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/administration", "layout");
  return {
    status: "success",
    message: changed
      ? `Accès mis à jour. La personne devra se reconnecter.${await stoppedNote(s.ctx, str(f, "id"))}`
      : "Rien à changer : cet accès est déjà réglé ainsi.",
  };
}

export async function resendInviteAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("members.manage");
  return uneSeuleFois(f, s.ctx.userId, async (): Promise<FormState> => {
    try {
      const r = await resendInvite(s.ctx, str(f, "id"));
      if (r.emailed) deliverAfterResponse(s.ctx.organizationId);
      revalidatePath("/administration", "layout");
      return {
        status: "success",
        message: r.emailed
          ? "Nouveau lien envoyé par e-mail. L'ancien marche encore jusqu'à sa date de fin ; pour l'annuler, retirez l'accès."
          : "Nouveau lien prêt. L'ancien marche encore jusqu'à sa date de fin ; pour l'annuler, retirez l'accès.",
        link: `${await origin()}/bienvenue#jeton=${r.token}`,
        linkLabel: LINK_LABEL,
      };
    } catch (e) {
      return fail(e);
    }
  });
}

export async function removeMemberAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("members.manage");
  try {
    await removeMember(s.ctx, str(f, "id"), undefined, { keepDevices: f.get("keepDevices") === "on" });
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/administration", "layout");
  // Depuis la fiche du membre (audit Réglages RG-12, lot 2) : retour à la liste, la fiche n'existe plus.
  if (str(f, "from") === "fiche") redirect("/administration/membres?supprime=1");
  return { status: "success", message: "Membre supprimé : cette personne n'a plus accès. Son historique reste." };
}

/** Transférer la direction : les deux comptes sont déconnectés, la page de connexion dit pourquoi (C07-175). */
export async function transferOwnershipAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("members.manage");
  try {
    // Un ordinateur laissé ouvert ne doit pas suffire à prendre le compte du restaurant (C18-048).
    await confirmOwnPassword(s.user.id, str(f, "password").slice(0, 256));
    await transferOwnership(s.ctx, str(f, "id"));
  } catch (e) {
    return fail(e);
  }
  redirect("/login?direction=transferee");
}

export async function resetLinkAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("members.manage");
  return uneSeuleFois(f, s.ctx.userId, async (): Promise<FormState> => {
    try {
      const r = await memberResetLink(s.ctx, str(f, "id"));
      return {
        status: "success",
        message: "Lien créé. Transmettez-le directement à la personne (SMS, de vive voix) :",
        link: `${await origin()}/reinitialiser#jeton=${r.token}`,
        linkLabel: "Lien de nouveau mot de passe (valable 24 heures, une seule utilisation) :",
      };
    } catch (e) {
      return fail(e);
    }
  });
}

export async function setMemberPermissionsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("members.manage");
  try {
    const r = await setMemberPermissions(
      s.ctx,
      str(f, "id"),
      f.getAll("permissions").map(String),
      undefined,
      undefined,
      str(f, "role") || undefined,
      str(f, "shown") || undefined,
    );
    revalidatePath("/administration", "layout");
    revalidatePath(`/administration/membres/${str(f, "id")}`);
    return {
      status: "success",
      message:
        (!r.added.length && !r.removed.length
          ? "Accès enregistrés : identiques à ceux du rôle."
          : `Accès enregistrés : ${pluriel(r.added.length, "ajouté")}, ${pluriel(r.removed.length, "retiré")} par rapport au rôle.`) +
        (await stoppedNote(s.ctx, str(f, "id"))),
    };
  } catch (e) {
    return fail(e);
  }
}

export async function applyJobProfileAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("members.manage");
  try {
    const r = await applyJobProfile(s.ctx, str(f, "id"), str(f, "profile"));
    revalidatePath("/administration", "layout");
    revalidatePath(`/administration/membres/${str(f, "id")}`);
    return {
      status: "success",
      message: `Profil appliqué : ${pluriel(r.added.length, "accès ajouté")}, ${pluriel(r.removed.length, "retiré")} par rapport au rôle.${await stoppedNote(s.ctx, str(f, "id"))}`,
    };
  } catch (e) {
    return fail(e);
  }
}

export async function resetMemberPermissionsAction(_p: FormState, f: FormData): Promise<FormState> {
  f = asForm(f);
  const s = await requirePage("members.manage");
  try {
    await resetMemberPermissions(s.ctx, str(f, "id"), undefined, str(f, "shown") || undefined);
  } catch (e) {
    return fail(e);
  }
  revalidatePath("/administration", "layout");
  revalidatePath(`/administration/membres/${str(f, "id")}`);
  return { status: "success", message: `Accès ramenés à ceux du rôle.${await stoppedNote(s.ctx, str(f, "id"))}` };
}

/** Vérifie l'intégrité du journal d'audit chaîné (TRA-001), droit « audit.view ». Lecture seule. */
export async function verifyAuditChainAction(_p: FormState, _f: FormData): Promise<FormState> {
  const s = await requirePage("audit.view");
  try {
    const r = await verifyAuditChain(s.ctx);
    return r.ok
      ? {
          status: "success",
          message: `Journal intègre : ${pluriel(r.lines, "ligne vérifiée")}, aucune modification ni suppression.${r.last ? ` Dernière ligne n° ${r.last.seq}, empreinte ${r.last.hash} : notez-les, une prochaine vérification doit montrer un numéro au moins égal et la même empreinte pour cette ligne.` : ""}`,
        }
      : {
          status: "error",
          message: `Journal altéré${r.broken!.seq === null ? "" : ` à la ligne n° ${r.broken!.seq}`} (${r.broken!.reason}). Prévenez l'exploitant : la dernière sauvegarde fait foi.`,
        };
  } catch (e) {
    return fail(e);
  }
}
